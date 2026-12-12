import "server-only";

import type { Prisma, SystemVerdict } from "@/generated/prisma/client";
import { closeActiveIntervalForFinalization } from "./activity-timing";
import { ApiProblem } from "./app-api";
import {
  attemptSelect,
  buildAttemptSnapshot,
  databaseNow,
  isRecord,
  parseOptions,
  toSubmissionReceipt,
} from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { addAutomaticRetrySources, countAttemptRetryEntries } from "./retry-queue";
import { resourceId } from "./family-commands";
import { fulfillPaperAssignment } from "./paper-assignments";
import { computeAttemptStars } from "./reward-rules";
import { loadLearnerRewards } from "./rewards";
import type {
  AttemptResult,
  AttemptResultQuestion,
  AttemptResultTopicHighlight,
  ChildQuestionOutcome,
  SubmissionReceipt,
} from "./paper-types";
import type { VerifiedAccount } from "./supabase";

export function toCents(decimal: Prisma.Decimal | string): bigint {
  const text = (typeof decimal === "string" ? decimal : decimal.toFixed(2)).trim();
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ""] = unsigned.split(".");
  const cents = BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
  return negative ? -cents : cents;
}

export function centsToString(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

export function normalizeFreeText(raw: string): string {
  return raw.trim().normalize("NFC").toLowerCase();
}

export type GradeableQuestion = {
  type: "CHOICE" | "TEXT";
  pointsCents: bigint;
  canonicalAnswer: string;
  validOptionIds: ReadonlySet<string>;
};

export type SavedResponse = {
  optionId: string | null;
  textAnswer: string | null;
} | null | undefined;

export type GradedQuestionResult = {
  verdict: SystemVerdict;
  pointsCents: bigint;
};

export function gradeQuestionResponse(
  question: GradeableQuestion,
  saved: SavedResponse,
  acceptedNormalizedAnswers?: ReadonlySet<string>,
): GradedQuestionResult {
  if (question.type === "CHOICE") {
    if (!saved || saved.optionId == null) {
      if (saved?.textAnswer != null && saved.textAnswer.trim().length > 0) {
        return { verdict: "INVALID", pointsCents: 0n };
      }
      return { verdict: "BLANK", pointsCents: 0n };
    }
    const chosen = saved.optionId.trim();
    if (!chosen) return { verdict: "BLANK", pointsCents: 0n };
    if (!question.validOptionIds.has(chosen)) {
      return { verdict: "INVALID", pointsCents: 0n };
    }
    if (chosen === question.canonicalAnswer.trim()) {
      return { verdict: "CORRECT", pointsCents: question.pointsCents };
    }
    return { verdict: "INCORRECT", pointsCents: 0n };
  }

  if (!saved || saved.textAnswer == null) {
    if (saved?.optionId != null && saved.optionId.trim().length > 0) {
      return { verdict: "INVALID", pointsCents: 0n };
    }
    return { verdict: "BLANK", pointsCents: 0n };
  }
  if (saved.textAnswer.includes("\0") || [...saved.textAnswer].length > 200) {
    return { verdict: "INVALID", pointsCents: 0n };
  }
  if (saved.textAnswer.trim().length === 0) {
    return { verdict: "BLANK", pointsCents: 0n };
  }

  const normalized = normalizeFreeText(saved.textAnswer);
  if (
    normalized === normalizeFreeText(question.canonicalAnswer)
    || Boolean(acceptedNormalizedAnswers?.has(normalized))
  ) {
    return { verdict: "CORRECT", pointsCents: question.pointsCents };
  }
  return { verdict: "INCORRECT", pointsCents: 0n };
}

export type FinalizeAttemptOptions = {
  attemptId: string;
  familyId: string;
  reason: "MANUAL" | "DEADLINE";
  expectedRevision?: number;
  acceptedAnswersByQuestion?: ReadonlyMap<string, ReadonlySet<string>>;
};

export async function finalizeAttemptInTransaction(
  tx: Prisma.TransactionClient,
  options: FinalizeAttemptOptions,
): Promise<SubmissionReceipt> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    select id from imo_private.attempts
    where id = ${options.attemptId}::uuid and family_id = ${options.familyId}::uuid
    for update
  `;
  const attempt = await tx.attempt.findFirst({
    where: { id: locked?.id ?? options.attemptId, familyId: options.familyId },
    select: attemptSelect,
  });
  if (!attempt) throw new ApiProblem(404, "NOT_FOUND");

  // Idempotent: a finalized attempt always returns its stored receipt.
  if (attempt.status !== "IN_PROGRESS") {
    return toSubmissionReceipt(attempt);
  }
  if (!locked) throw new ApiProblem(404, "NOT_FOUND");

  const now = await databaseNow(tx);
  const pastDeadline = attempt.mode === "MOCK" && attempt.deadlineAt != null && now >= attempt.deadlineAt;
  const effectiveReason: "MANUAL" | "DEADLINE" =
    options.reason === "DEADLINE" || pastDeadline ? "DEADLINE" : "MANUAL";

  if (
    effectiveReason === "MANUAL"
    && options.expectedRevision !== undefined
    && options.expectedRevision !== attempt.revision
  ) {
    const current = await buildAttemptSnapshot(tx, attempt, now);
    throw new ApiProblem(409, "ATTEMPT_REVISION_STALE", { current });
  }

  const submittedAt = effectiveReason === "DEADLINE" && attempt.deadlineAt ? attempt.deadlineAt : now;

  const placements = await tx.paperQuestion.findMany({
    where: { paperVersionId: attempt.paperVersionId },
    orderBy: { position: "asc" },
    select: {
      questionVersionId: true,
      questionVersion: {
        select: {
          id: true,
          type: true,
          points: true,
          content: true,
          answer: true,
        },
      },
    },
  });

  const savedAnswers = await tx.attemptAnswer.findMany({
    where: { attemptId: attempt.id, familyId: attempt.familyId },
    select: {
      questionVersionId: true,
      optionId: true,
      textAnswer: true,
    },
  });
  const answerByQuestion = new Map(savedAnswers.map((row) => [row.questionVersionId, row]));

  let acceptedAnswersByQuestion = options.acceptedAnswersByQuestion;
  if (!acceptedAnswersByQuestion) {
    const textQuestionIds = placements
      .filter((placement) => placement.questionVersion.type === "TEXT")
      .map((placement) => placement.questionVersionId);
    if (textQuestionIds.length > 0) {
      const acceptedRows = await tx.acceptedAnswer.findMany({
        where: {
          familyId: attempt.familyId,
          questionVersionId: { in: textQuestionIds },
          removedAt: null,
        },
        select: {
          questionVersionId: true,
          normalizedText: true,
        },
      });
      const map = new Map<string, Set<string>>();
      for (const row of acceptedRows) {
        let bucket = map.get(row.questionVersionId);
        if (!bucket) {
          bucket = new Set();
          map.set(row.questionVersionId, bucket);
        }
        bucket.add(row.normalizedText);
      }
      acceptedAnswersByQuestion = map;
    }
  }

  let systemPointsCents = 0n;
  let maxPointsCents = 0n;
  const gradeRows: Prisma.SystemGradeCreateManyInput[] = [];

  for (const placement of placements) {
    const qv = placement.questionVersion;
    const pointsCents = toCents(qv.points);
    maxPointsCents += pointsCents;

    const rawContent = isRecord(qv.content) ? qv.content : {};
    const validOptionIds = new Set(parseOptions(rawContent.options).map((opt) => opt.id));
    const result = gradeQuestionResponse(
      {
        type: qv.type,
        pointsCents,
        canonicalAnswer: qv.answer,
        validOptionIds,
      },
      answerByQuestion.get(qv.id),
      acceptedAnswersByQuestion?.get(qv.id),
    );

    systemPointsCents += result.pointsCents;
    gradeRows.push({
      attemptId: attempt.id,
      familyId: attempt.familyId,
      paperVersionId: attempt.paperVersionId,
      questionVersionId: qv.id,
      verdict: result.verdict,
      points: centsToString(result.pointsCents),
      maxPoints: centsToString(pointsCents),
      gradedAt: submittedAt,
    });
  }

  const systemPointsText = centsToString(systemPointsCents);
  const maxPointsText = centsToString(maxPointsCents);
  const finalTiming = await closeActiveIntervalForFinalization(tx, attempt, submittedAt);

  // Update attempt status to SUBMITTED before inserting system_grades so RLS confirms
  // the attempt is finalized and seals attempt_answers against further edits.
  const updated = await tx.attempt.update({
    where: { id: attempt.id },
    data: {
      status: "SUBMITTED",
      submittedAt,
      submissionReason: effectiveReason,
      systemPoints: systemPointsText,
      effectivePoints: systemPointsText,
      maxPoints: maxPointsText,
      activeDurationMs: finalTiming.activeDurationMs,
      activeDurationSeconds: finalTiming.activeDurationSeconds,
      activeSessionId: null,
      activeQuestionId: null,
      lastActivityAt: null,
    },
    select: attemptSelect,
  });

  if (gradeRows.length > 0) {
    await tx.systemGrade.createMany({ data: gradeRows });
  }

  // Follow-up commits with the grades: clear the fulfilled paper assignment and queue
  // incorrect and unanswered questions for retry using the submitted system verdicts (FR-23).
  await fulfillPaperAssignment(tx, attempt, submittedAt);
  await addAutomaticRetrySources(
    tx,
    { familyId: attempt.familyId, learnerId: attempt.learnerId, attemptId: attempt.id, now },
    gradeRows.filter((row) => row.verdict !== "CORRECT").map((row) => row.questionVersionId),
  );

  return toSubmissionReceipt(updated);
}

function parseSubmitRevision(body: Record<string, unknown>): number {
  const revision = body.revision;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { revision: "INVALID_REVISION" } });
  }
  return revision;
}

export function submitAttempt(
  account: VerifiedAccount,
  attemptParam: string,
  body: Record<string, unknown>,
): Promise<SubmissionReceipt> {
  const attemptId = resourceId(attemptParam);
  const revision = parseSubmitRevision(body);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    return finalizeAttemptInTransaction(tx, {
      attemptId,
      familyId: member.familyId,
      reason: "MANUAL",
      expectedRevision: revision,
    });
  });
}

function mapVerdictToChildOutcome(verdict: SystemVerdict): ChildQuestionOutcome {
  if (verdict === "CORRECT") return "CORRECT";
  if (verdict === "BLANK") return "BLANK";
  return "REVISIT";
}

export function getAttemptResult(
  account: VerifiedAccount,
  attemptParam: string,
): Promise<AttemptResult> {
  const attemptId = resourceId(attemptParam);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const loadResultAttempt = () => tx.attempt.findFirst({
      where: { id: attemptId, familyId: member.familyId },
      select: {
        ...attemptSelect,
        learner: {
          select: {
            id: true,
            nickname: true,
            grade: true,
          },
        },
        paperVersion: {
          select: {
            grade: true,
            year: true,
            round: true,
            title: true,
            number: true,
            durationMinutes: true,
            sections: true,
            paper: {
              select: {
                competitionCode: true,
              },
            },
            questions: {
              orderBy: { position: "asc" },
              select: {
                position: true,
                section: true,
                questionVersionId: true,
                questionVersion: {
                  select: {
                    topic: true,
                  },
                },
              },
            },
          },
        },
        systemGrades: {
          select: {
            questionVersionId: true,
            verdict: true,
            points: true,
            maxPoints: true,
          },
        },
        gradeOverrides: {
          select: {
            questionVersionId: true,
            verdict: true,
            points: true,
          },
        },
      },
    });

    let attempt = await loadResultAttempt();
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
    if (attempt.status === "IN_PROGRESS") {
      if (attempt.mode === "MOCK" && attempt.deadlineAt != null) {
        const now = await databaseNow(tx);
        if (now >= attempt.deadlineAt) {
          await finalizeAttemptInTransaction(tx, {
            attemptId: attempt.id,
            familyId: member.familyId,
            reason: "DEADLINE",
          });
          attempt = await loadResultAttempt();
          if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
        }
      }
      if (attempt.status === "IN_PROGRESS") {
        throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED", {
          current: { attemptId: attempt.id, status: attempt.status },
        });
      }
    }

    const receipt = toSubmissionReceipt(attempt);
    const gradeByQuestion = new Map(attempt.systemGrades.map((row) => [row.questionVersionId, row]));
    const overrideByQuestion = new Map(attempt.gradeOverrides.map((row) => [row.questionVersionId, row]));

    const declaredSections = Array.isArray(attempt.paperVersion.sections)
      ? attempt.paperVersion.sections.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    const sectionCodes = [...declaredSections];
    for (const placement of attempt.paperVersion.questions) {
      if (!sectionCodes.includes(placement.section)) sectionCodes.push(placement.section);
    }
    const sectionNumberByCode = new Map(sectionCodes.map((code, index) => [code, index + 1]));

    const outcomes: AttemptResultQuestion[] = [];
    const blankNumbers: number[] = [];
    let correctCount = 0;
    let revisitCount = 0;
    const topicTotals = new Map<string, { topic: string; correctCount: number; totalCount: number }>();

    for (const placement of attempt.paperVersion.questions) {
      const systemGrade = gradeByQuestion.get(placement.questionVersionId);
      const systemVerdict: SystemVerdict = systemGrade?.verdict ?? "BLANK";
      const override = overrideByQuestion.get(placement.questionVersionId);

      // Completion counts always reflect the submitted responses (FR-16 / AC-73).
      if (systemVerdict === "BLANK") {
        blankNumbers.push(placement.position);
      }

      const outcome: ChildQuestionOutcome = override
        ? (override.verdict === "CORRECT" ? "CORRECT" : "REVISIT")
        : mapVerdictToChildOutcome(systemVerdict);
      if (outcome === "CORRECT") correctCount += 1;
      else if (outcome === "REVISIT") revisitCount += 1;

      const topic = placement.questionVersion.topic;
      const existingTopic = topicTotals.get(topic);
      if (existingTopic) {
        existingTopic.totalCount += 1;
        if (outcome === "CORRECT") existingTopic.correctCount += 1;
      } else {
        topicTotals.set(topic, {
          topic,
          correctCount: outcome === "CORRECT" ? 1 : 0,
          totalCount: 1,
        });
      }

      outcomes.push({
        questionId: placement.questionVersionId,
        number: placement.position,
        section: placement.section,
        sectionNumber: sectionNumberByCode.get(placement.section) ?? 1,
        outcome,
      });
    }

    let bestTopic: AttemptResultTopicHighlight | null = null;
    for (const entry of topicTotals.values()) {
      if (entry.correctCount === 0) continue;
      if (!bestTopic) {
        bestTopic = entry;
        continue;
      }
      const left = entry.correctCount * bestTopic.totalCount;
      const right = bestTopic.correctCount * entry.totalCount;
      if (left > right || (left === right && entry.correctCount > bestTopic.correctCount)) {
        bestTopic = entry;
      }
    }

    const totalQuestions = outcomes.length;
    const blankCount = blankNumbers.length;
    const answeredCount = totalQuestions - blankCount;
    const systemPointsCents = attempt.systemPoints != null ? toCents(attempt.systemPoints) : 0n;
    const maxPointsCents = attempt.maxPoints != null ? toCents(attempt.maxPoints) : 0n;
    const effectivePointsText = (attempt.effectivePoints ?? attempt.systemPoints)?.toFixed(2) ?? "0.00";

    return {
      receipt,
      learner: attempt.learner,
      paper: {
        competitionCode: attempt.paperVersion.paper.competitionCode,
        grade: attempt.paperVersion.grade,
        year: attempt.paperVersion.year,
        round: attempt.paperVersion.round,
        title: attempt.paperVersion.title,
        number: attempt.paperVersion.number,
        durationMinutes: attempt.paperVersion.durationMinutes,
      },
      mode: attempt.mode,
      attemptNumber: attempt.attemptNumber,
      activeDurationSeconds: attempt.activeDurationSeconds,
      effectivePoints: effectivePointsText,
      maxPoints: receipt.maxPoints,
      provisional: attempt.status === "SUBMITTED",
      totalQuestions,
      answeredCount,
      blankCount,
      blankNumbers,
      correctCount,
      revisitCount,
      bestTopic,
      starsEarned: computeAttemptStars(systemPointsCents, maxPointsCents),
      retryAddedCount: await countAttemptRetryEntries(tx, member.familyId, attempt.id),
      // Badges this submission was the first to earn.
      earnedBadges: (await loadLearnerRewards(tx, member.familyId, attempt.learner.id, await databaseNow(tx)))
        .badges.filter((badge) => badge.attemptId === attempt.id)
        .map((badge) => ({ code: badge.code })),
      outcomes,
      reviewUrl: `/parent/review/${attempt.id}`,
      homeUrl: `/learn/${attempt.learner.id}`,
    };
  });
}
