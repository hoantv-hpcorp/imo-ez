import "server-only";

import type { OverrideVerdict, Prisma, SystemVerdict } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow, isRecord, parseOptions, parseSupport } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership, uidPattern } from "./family";
import { auditFamilyEvent, familyCommand, resourceId } from "./family-commands";
import { centsToString, normalizeFreeText, toCents } from "./grading";
import { assignRetryQuestionInTransaction, reconcileAttemptRetry } from "./retry-queue";
import {
  isAnswerPresent,
  type AcceptedAnswerAddResponse,
  type AcceptedAnswerEntry,
  type AcceptedAnswerListResponse,
  type AcceptedAnswerRemoveResponse,
  type AttemptAnswerValue,
  type AttemptChoiceOption,
  type AttemptFigure,
  type AttemptMediaRef,
  type HomeNote,
  type OverrideVerdictValue,
  type ParentNoteSummary,
  type RetryAssignmentResponse,
  type ReviewQuestion,
  type ReviewRetryAssignment,
  type ReviewSnapshot,
  type ReviewTopicSummary,
} from "./paper-types";
import type { VerifiedAccount } from "./supabase";

type NormalizedOverrideInput = {
  questionId: string;
  verdict: OverrideVerdictValue;
  reason: string | null;
};

const reviewAttemptSelect = {
  id: true,
  familyId: true,
  learnerId: true,
  paperId: true,
  paperVersionId: true,
  attemptNumber: true,
  mode: true,
  status: true,
  submittedAt: true,
  submissionReason: true,
  activeDurationSeconds: true,
  systemPoints: true,
  effectivePoints: true,
  maxPoints: true,
  reviewRevision: true,
  reviewedAt: true,
  reviewedByAccountId: true,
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
        orderBy: { position: "asc" as const },
        select: {
          position: true,
          section: true,
          questionVersionId: true,
          questionVersion: {
            select: {
              id: true,
              type: true,
              points: true,
              topic: true,
              content: true,
              answer: true,
              media: {
                orderBy: [{ purpose: "asc" as const }, { position: "asc" as const }],
                select: {
                  purpose: true,
                  position: true,
                  assetId: true,
                  altText: true,
                  essential: true,
                  asset: {
                    select: {
                      width: true,
                      height: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  answers: {
    select: {
      questionVersionId: true,
      optionId: true,
      textAnswer: true,
      flagged: true,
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
      reason: true,
    },
  },
  questionActivities: {
    select: {
      questionVersionId: true,
      activeSeconds: true,
    },
  },
} satisfies Prisma.AttemptSelect;

function toMediaRef(media: {
  assetId: string;
  altText: string | null;
  essential: boolean;
  asset: { width: number | null; height: number | null };
}): AttemptMediaRef {
  return {
    mediaId: media.assetId,
    width: media.asset.width,
    height: media.asset.height,
    altText: media.altText,
    essential: media.essential,
  };
}

async function resolveActorLabel(tx: Prisma.TransactionClient, accountId: string | null): Promise<string | null> {
  if (!accountId) return null;
  const [row] = await tx.$queryRaw<{ label: string | null }[]>`
    select imo_private.family_actor_label(${accountId}::uuid) as label
  `;
  return row?.label ?? null;
}

async function latestAttemptNote(
  tx: Prisma.TransactionClient,
  familyId: string,
  attemptId: string,
): Promise<ParentNoteSummary | null> {
  const row = await tx.parentNote.findFirst({
    where: { familyId, attemptId },
    orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    select: { id: true, text: true, publishedAt: true },
  });
  return row ? { noteId: row.id, text: row.text, publishedAt: row.publishedAt.toISOString() } : null;
}

async function buildReviewSnapshot(
  tx: Prisma.TransactionClient,
  attemptId: string,
  familyId: string,
  canManageAcceptedAnswers: boolean,
): Promise<ReviewSnapshot> {
  const attempt = await tx.attempt.findFirst({
    where: { id: attemptId, familyId },
    select: reviewAttemptSelect,
  });
  if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
  if (attempt.status === "IN_PROGRESS" || !attempt.submittedAt || !attempt.submissionReason) {
    throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED", {
      current: { attemptId: attempt.id, status: attempt.status },
    });
  }

  const answerByQuestion = new Map(attempt.answers.map((row) => [row.questionVersionId, row]));
  const gradeByQuestion = new Map(attempt.systemGrades.map((row) => [row.questionVersionId, row]));
  const overrideByQuestion = new Map(attempt.gradeOverrides.map((row) => [row.questionVersionId, row]));
  const activityByQuestion = new Map(attempt.questionActivities.map((row) => [row.questionVersionId, row.activeSeconds]));

  const acceptedByQuestion = new Map<string, AcceptedAnswerEntry[]>();
  if (canManageAcceptedAnswers) {
    const textQuestionIds = attempt.paperVersion.questions
      .filter((placement) => placement.questionVersion.type === "TEXT")
      .map((placement) => placement.questionVersionId);
    if (textQuestionIds.length > 0) {
      const acceptedRows = await tx.acceptedAnswer.findMany({
        where: {
          familyId,
          questionVersionId: { in: textQuestionIds },
          removedAt: null,
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          questionVersionId: true,
          rawText: true,
          createdAt: true,
        },
      });
      for (const row of acceptedRows) {
        const list = acceptedByQuestion.get(row.questionVersionId) ?? [];
        list.push({
          id: row.id,
          text: row.rawText,
          createdAt: row.createdAt.toISOString(),
        });
        acceptedByQuestion.set(row.questionVersionId, list);
      }
    }
  }

  const declaredSections = Array.isArray(attempt.paperVersion.sections)
    ? attempt.paperVersion.sections.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const sectionCodes = [...declaredSections];
  for (const placement of attempt.paperVersion.questions) {
    if (!sectionCodes.includes(placement.section)) sectionCodes.push(placement.section);
  }
  const sectionNumberByCode = new Map(sectionCodes.map((code, index) => [code, index + 1]));

  // A question shows as assigned while this attempt's manual source keeps its item active.
  const manualSources = await tx.retrySource.findMany({
    where: { familyId, attemptId: attempt.id, kind: "MANUAL", retryItem: { status: "ACTIVE" } },
    select: {
      cycle: true,
      retryItem: { select: { id: true, cycle: true, dueAt: true, questionVersionId: true } },
    },
  });
  const assignmentByQuestion = new Map<string, ReviewRetryAssignment>();
  for (const source of manualSources) {
    if (source.cycle !== source.retryItem.cycle) continue;
    assignmentByQuestion.set(source.retryItem.questionVersionId, {
      retryItemId: source.retryItem.id,
      dueAt: source.retryItem.dueAt.toISOString(),
    });
  }
  const note = await latestAttemptNote(tx, familyId, attempt.id);

  const topicMap = new Map<string, ReviewTopicSummary>();
  const questions: ReviewQuestion[] = [];

  for (const placement of attempt.paperVersion.questions) {
    const qv = placement.questionVersion;
    const rawContent = isRecord(qv.content) ? qv.content : {};
    const originalText = typeof rawContent.originalText === "string" ? rawContent.originalText : "";
    const support = parseSupport(rawContent.support);
    const storedOptions = parseOptions(rawContent.options);

    const figures: AttemptFigure[] = [];
    const optionMediaByPos = new Map<number, AttemptMediaRef>();
    for (const media of qv.media) {
      if (media.purpose === "FIGURE" || media.purpose === "QUESTION_SNAPSHOT") {
        figures.push({
          ...toMediaRef(media),
          purpose: media.purpose,
          position: media.position,
        });
      } else if (media.purpose === "OPTION") {
        optionMediaByPos.set(media.position, toMediaRef(media));
      }
    }

    const options: AttemptChoiceOption[] = storedOptions.map((opt) => ({
      id: opt.id,
      text: opt.text ?? null,
      media: opt.mediaPosition != null ? (optionMediaByPos.get(opt.mediaPosition) ?? null) : null,
    }));

    const saved = answerByQuestion.get(qv.id);
    let answer: AttemptAnswerValue = null;
    if (saved) {
      if (qv.type === "CHOICE" && saved.optionId != null) {
        answer = { optionId: saved.optionId };
      } else if (qv.type === "TEXT" && saved.textAnswer != null) {
        answer = { text: saved.textAnswer };
      }
    }

    const systemGrade = gradeByQuestion.get(qv.id);
    const systemVerdict: SystemVerdict = systemGrade?.verdict ?? "BLANK";
    const systemPoints = systemGrade ? systemGrade.points.toFixed(2) : "0.00";

    const override = overrideByQuestion.get(qv.id);
    const effectiveVerdict: SystemVerdict = override ? override.verdict : systemVerdict;
    const effectivePoints = override ? override.points.toFixed(2) : systemPoints;

    const existingTopic = topicMap.get(qv.topic);
    if (existingTopic) {
      existingTopic.totalCount += 1;
      if (effectiveVerdict === "CORRECT") existingTopic.correctCount += 1;
    } else {
      topicMap.set(qv.topic, {
        topic: qv.topic,
        correctCount: effectiveVerdict === "CORRECT" ? 1 : 0,
        totalCount: 1,
      });
    }

    questions.push({
      questionId: qv.id,
      number: placement.position,
      section: placement.section,
      sectionNumber: sectionNumberByCode.get(placement.section) ?? 1,
      topic: qv.topic,
      type: qv.type,
      points: qv.points.toFixed(2),
      originalText,
      translation: support?.type === "translation" ? support.text : null,
      glossary: support?.type === "vocabulary" ? support.items : [],
      figures,
      options,
      canonicalAnswer: qv.answer,
      answer,
      answered: isAnswerPresent(answer),
      flagged: saved?.flagged ?? false,
      durationSeconds: activityByQuestion.get(qv.id) ?? null,
      systemVerdict,
      systemPoints,
      effectiveVerdict,
      effectivePoints,
      override: override
        ? {
          verdict: override.verdict,
          reason: override.reason,
          points: override.points.toFixed(2),
        }
        : null,
      acceptedAnswers: canManageAcceptedAnswers && qv.type === "TEXT"
        ? (acceptedByQuestion.get(qv.id) ?? [])
        : [],
      retryAssignment: assignmentByQuestion.get(qv.id) ?? null,
    });
  }

  const actorLabel = await resolveActorLabel(tx, attempt.reviewedByAccountId);
  const systemPointsText = attempt.systemPoints?.toFixed(2) ?? "0.00";
  const effectivePointsText = (attempt.effectivePoints ?? attempt.systemPoints)?.toFixed(2) ?? "0.00";
  const maxPointsText = attempt.maxPoints?.toFixed(2) ?? "0.00";

  return {
    attemptId: attempt.id,
    learnerId: attempt.learnerId,
    learner: attempt.learner,
    paperId: attempt.paperId,
    paperVersionId: attempt.paperVersionId,
    attemptNumber: attempt.attemptNumber,
    mode: attempt.mode,
    status: attempt.status,
    submittedAt: attempt.submittedAt.toISOString(),
    submissionReason: attempt.submissionReason,
    activeDurationSeconds: attempt.activeDurationSeconds,
    paper: {
      competitionCode: attempt.paperVersion.paper.competitionCode,
      grade: attempt.paperVersion.grade,
      year: attempt.paperVersion.year,
      round: attempt.paperVersion.round,
      title: attempt.paperVersion.title,
      number: attempt.paperVersion.number,
      durationMinutes: attempt.paperVersion.durationMinutes,
    },
    systemPoints: systemPointsText,
    effectivePoints: effectivePointsText,
    maxPoints: maxPointsText,
    provisional: attempt.status === "SUBMITTED",
    reviewRevision: attempt.reviewRevision,
    reviewedAt: attempt.reviewedAt ? attempt.reviewedAt.toISOString() : null,
    reviewedBy: attempt.reviewedByAccountId
      ? { accountId: attempt.reviewedByAccountId, label: actorLabel }
      : null,
    canManageAcceptedAnswers,
    topics: [...topicMap.values()],
    questions,
    note,
    resultUrl: `/attempts/${attempt.id}/result`,
  };
}

export function getAttemptReview(
  account: VerifiedAccount,
  attemptParam: string,
): Promise<ReviewSnapshot> {
  const attemptId = resourceId(attemptParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    return buildReviewSnapshot(tx, attemptId, member.familyId, member.role === "ADMIN");
  });
}

function parseReviewInput(body: Record<string, unknown>): {
  reviewRevision: number;
  overrides: NormalizedOverrideInput[];
} {
  const fields: Record<string, string> = {};
  const reviewRevision = body.reviewRevision;
  if (typeof reviewRevision !== "number" || !Number.isInteger(reviewRevision) || reviewRevision < 0) {
    fields.reviewRevision = "INVALID_REVIEW_REVISION";
  }

  const rawOverrides = body.overrides;
  if (!Array.isArray(rawOverrides)) {
    fields.overrides = "INVALID_OVERRIDES";
  }
  if (Object.keys(fields).length > 0) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields });
  }

  const seen = new Set<string>();
  const overrides: NormalizedOverrideInput[] = [];
  for (let index = 0; index < (rawOverrides as unknown[]).length; index += 1) {
    const item = (rawOverrides as unknown[])[index];
    if (!isRecord(item)) {
      fields[`overrides.${index}`] = "INVALID_OVERRIDE";
      continue;
    }
    const rawId = item.questionId;
    if (typeof rawId !== "string" || !uidPattern.test(rawId)) {
      fields[`overrides.${index}.questionId`] = "INVALID_ID";
      continue;
    }
    const questionId = rawId.toLowerCase();
    if (seen.has(questionId)) {
      fields[`overrides.${questionId}`] = "DUPLICATE_QUESTION";
      continue;
    }
    seen.add(questionId);

    const verdict = item.verdict;
    if (verdict !== "CORRECT" && verdict !== "INCORRECT") {
      fields[`overrides.${questionId}.verdict`] = "INVALID_VERDICT";
      continue;
    }

    let reason: string | null = null;
    if (item.reason !== undefined && item.reason !== null) {
      if (typeof item.reason !== "string" || item.reason.includes("\0")) {
        fields[`overrides.${questionId}.reason`] = "INVALID_REASON";
        continue;
      }
      const trimmed = item.reason.trim();
      if ([...trimmed].length > 240) {
        fields[`overrides.${questionId}.reason`] = "REASON_TOO_LONG";
        continue;
      }
      reason = trimmed.length > 0 ? trimmed : null;
    }

    overrides.push({ questionId, verdict, reason });
  }

  if (Object.keys(fields).length > 0) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields });
  }

  overrides.sort((a, b) => a.questionId.localeCompare(b.questionId));
  return { reviewRevision: reviewRevision as number, overrides };
}

export function saveAttemptReview(
  account: VerifiedAccount,
  attemptParam: string,
  body: Record<string, unknown>,
  key: string,
): Promise<ReviewSnapshot> {
  const attemptId = resourceId(attemptParam);
  const { reviewRevision, overrides } = parseReviewInput(body);

  return familyCommand<ReviewSnapshot>(
    account,
    {
      action: "REVIEW_SAVE",
      key,
      input: { attemptId, reviewRevision, overrides },
    },
    async (tx, member) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        select id from imo_private.attempts
        where id = ${attemptId}::uuid and family_id = ${member.familyId}::uuid
        for update
      `;
      if (!locked) throw new ApiProblem(404, "NOT_FOUND");

      const attempt = await tx.attempt.findFirst({
        where: { id: attemptId, familyId: member.familyId },
        select: {
          id: true,
          familyId: true,
          learnerId: true,
          paperVersionId: true,
          status: true,
          reviewRevision: true,
          systemGrades: {
            select: {
              questionVersionId: true,
              verdict: true,
              points: true,
              maxPoints: true,
            },
          },
        },
      });
      if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
      if (attempt.status === "IN_PROGRESS") {
        throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED", {
          current: { attemptId: attempt.id, status: attempt.status },
        });
      }

      const canManageAcceptedAnswers = member.role === "ADMIN";
      if (attempt.reviewRevision !== reviewRevision) {
        const current = await buildReviewSnapshot(tx, attempt.id, member.familyId, canManageAcceptedAnswers);
        throw new ApiProblem(409, "REVIEW_REVISION_STALE", { current });
      }

      const systemGradeByQuestion = new Map(
        attempt.systemGrades.map((row) => [row.questionVersionId, row]),
      );

      const fields: Record<string, string> = {};
      const overrideByQuestion = new Map<string, NormalizedOverrideInput>();
      for (const entry of overrides) {
        const systemGrade = systemGradeByQuestion.get(entry.questionId);
        if (!systemGrade) {
          fields[`overrides.${entry.questionId}`] = "UNKNOWN_QUESTION";
          continue;
        }
        if (systemGrade.verdict === "BLANK" && entry.verdict === "CORRECT" && !entry.reason) {
          fields[`overrides.${entry.questionId}.reason`] = "REASON_REQUIRED";
          continue;
        }
        overrideByQuestion.set(entry.questionId, entry);
      }
      if (Object.keys(fields).length > 0) {
        throw new ApiProblem(422, "INVALID_INPUT", { fields });
      }

      let effectivePointsCents = 0n;
      const overrideRows: Prisma.GradeOverrideCreateManyInput[] = [];
      const nextRevision = attempt.reviewRevision + 1;
      const now = await databaseNow(tx);

      for (const systemGrade of attempt.systemGrades) {
        const maxPointsCents = toCents(systemGrade.maxPoints);
        const override = overrideByQuestion.get(systemGrade.questionVersionId);
        if (override) {
          const overridePointsCents = override.verdict === "CORRECT" ? maxPointsCents : 0n;
          effectivePointsCents += overridePointsCents;
          overrideRows.push({
            attemptId: attempt.id,
            familyId: member.familyId,
            paperVersionId: attempt.paperVersionId,
            questionVersionId: systemGrade.questionVersionId,
            reviewRevision: nextRevision,
            verdict: override.verdict as OverrideVerdict,
            points: centsToString(overridePointsCents),
            maxPoints: centsToString(maxPointsCents),
            reason: override.reason,
            actorAccountId: account.id,
            updatedAt: now,
          });
        } else {
          effectivePointsCents += toCents(systemGrade.points);
        }
      }

      const effectivePointsText = centsToString(effectivePointsCents);

      await tx.attempt.update({
        where: { id: attempt.id },
        data: {
          status: "REVIEWED",
          reviewRevision: nextRevision,
          reviewedAt: now,
          reviewedByAccountId: account.id,
          effectivePoints: effectivePointsText,
        },
      });

      await tx.gradeOverride.deleteMany({
        where: { attemptId: attempt.id, familyId: member.familyId },
      });
      if (overrideRows.length > 0) {
        await tx.gradeOverride.createMany({ data: overrideRows });
      }

      await tx.reviewRevision.create({
        data: {
          attemptId: attempt.id,
          revision: nextRevision,
          familyId: member.familyId,
          paperVersionId: attempt.paperVersionId,
          actorAccountId: account.id,
          effectivePoints: effectivePointsText,
          overrideCount: overrideRows.length,
          overrides: overrides.map((entry) => ({
            questionId: entry.questionId,
            verdict: entry.verdict,
            reason: entry.reason,
          })),
          committedAt: now,
        },
      });

      // Each saved review reconciles automatic retry against the committed effective verdicts.
      const effectiveVerdicts = new Map(attempt.systemGrades.map((grade) => [
        grade.questionVersionId,
        overrideByQuestion.get(grade.questionVersionId)?.verdict ?? grade.verdict,
      ]));
      await reconcileAttemptRetry(
        tx,
        { familyId: member.familyId, learnerId: attempt.learnerId, attemptId: attempt.id, now },
        effectiveVerdicts,
      );

      await auditFamilyEvent(tx, account.id, attempt.id, "REVIEW_SAVE");

      return buildReviewSnapshot(tx, attempt.id, member.familyId, canManageAcceptedAnswers);
    },
  );
}

async function resolveSubmittedTextQuestion(
  tx: Prisma.TransactionClient,
  familyId: string,
  attemptId: string,
  questionId: string,
) {
  const attempt = await tx.attempt.findFirst({
    where: { id: attemptId, familyId },
    select: {
      id: true,
      paperVersionId: true,
      status: true,
    },
  });
  if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
  if (attempt.status === "IN_PROGRESS") {
    throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED", {
      current: { attemptId: attempt.id, status: attempt.status },
    });
  }

  const placement = await tx.paperQuestion.findUnique({
    where: {
      paperVersionId_questionVersionId: {
        paperVersionId: attempt.paperVersionId,
        questionVersionId: questionId,
      },
    },
    select: {
      questionVersion: {
        select: {
          id: true,
          type: true,
          answer: true,
        },
      },
    },
  });
  if (!placement) throw new ApiProblem(404, "NOT_FOUND");
  if (placement.questionVersion.type !== "TEXT") {
    throw new ApiProblem(422, "NOT_FREE_TEXT", { fields: { questionId: "NOT_FREE_TEXT" } });
  }
  return placement.questionVersion;
}

export function listAcceptedAnswers(
  account: VerifiedAccount,
  attemptParam: string,
  questionParam: string,
): Promise<AcceptedAnswerListResponse> {
  const attemptId = resourceId(attemptParam);
  const questionId = resourceId(questionParam);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    if (member.role !== "ADMIN") throw new ApiProblem(403, "ADMIN_REQUIRED");

    const question = await resolveSubmittedTextQuestion(tx, member.familyId, attemptId, questionId);
    const rows = await tx.acceptedAnswer.findMany({
      where: {
        familyId: member.familyId,
        questionVersionId: question.id,
        removedAt: null,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        rawText: true,
        createdAt: true,
      },
    });

    return {
      questionId: question.id,
      canonicalAnswer: question.answer,
      acceptedAnswers: rows.map((row) => ({
        id: row.id,
        text: row.rawText,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}

function parseAcceptedAnswerText(body: Record<string, unknown>): string {
  const raw = body.text;
  if (typeof raw !== "string" || raw.includes("\0")) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "INVALID_ACCEPTED_ANSWER" } });
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "ACCEPTED_ANSWER_REQUIRED" } });
  }
  if ([...trimmed].length > 200) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "ACCEPTED_ANSWER_TOO_LONG" } });
  }
  return trimmed;
}

export function addAcceptedAnswer(
  account: VerifiedAccount,
  attemptParam: string,
  questionParam: string,
  body: Record<string, unknown>,
  key: string,
): Promise<AcceptedAnswerAddResponse> {
  const attemptId = resourceId(attemptParam);
  const questionId = resourceId(questionParam);
  const trimmedText = parseAcceptedAnswerText(body);
  const normalizedText = normalizeFreeText(trimmedText);

  return familyCommand<AcceptedAnswerAddResponse>(
    account,
    {
      action: "ACCEPTED_ANSWER_ADD",
      key,
      admin: true,
      input: { attemptId, questionId, text: trimmedText },
    },
    async (tx, member) => {
      const question = await resolveSubmittedTextQuestion(tx, member.familyId, attemptId, questionId);
      if (normalizedText === normalizeFreeText(question.answer)) {
        return {
          status: "DUPLICATE_CANONICAL",
          acceptedAnswer: null,
        };
      }

      const existing = await tx.acceptedAnswer.findFirst({
        where: {
          familyId: member.familyId,
          questionVersionId: question.id,
          normalizedText,
          removedAt: null,
        },
        select: {
          id: true,
          rawText: true,
          createdAt: true,
        },
      });
      if (existing) {
        return {
          status: "DUPLICATE_EXISTING",
          acceptedAnswer: {
            id: existing.id,
            text: existing.rawText,
            createdAt: existing.createdAt.toISOString(),
          },
        };
      }

      const created = await tx.acceptedAnswer.create({
        data: {
          familyId: member.familyId,
          questionVersionId: question.id,
          rawText: trimmedText,
          normalizedText,
          createdByAccountId: account.id,
        },
        select: {
          id: true,
          rawText: true,
          createdAt: true,
        },
      });

      await auditFamilyEvent(tx, account.id, created.id, "ACCEPTED_ANSWER_ADD");

      return {
        status: "CREATED",
        acceptedAnswer: {
          id: created.id,
          text: created.rawText,
          createdAt: created.createdAt.toISOString(),
        },
      };
    },
  );
}

export function removeAcceptedAnswer(
  account: VerifiedAccount,
  attemptParam: string,
  questionParam: string,
  answerParam: string,
  key: string,
): Promise<AcceptedAnswerRemoveResponse> {
  const attemptId = resourceId(attemptParam);
  const questionId = resourceId(questionParam);
  const answerId = resourceId(answerParam);

  return familyCommand<AcceptedAnswerRemoveResponse>(
    account,
    {
      action: "ACCEPTED_ANSWER_REMOVE",
      key,
      admin: true,
      input: { attemptId, questionId, answerId },
    },
    async (tx, member) => {
      const question = await resolveSubmittedTextQuestion(tx, member.familyId, attemptId, questionId);
      const existing = await tx.acceptedAnswer.findFirst({
        where: {
          id: answerId,
          familyId: member.familyId,
          questionVersionId: question.id,
        },
        select: {
          id: true,
          removedAt: true,
        },
      });
      if (!existing) throw new ApiProblem(404, "NOT_FOUND");
      if (existing.removedAt) {
        return {
          answerId: existing.id,
          removedAt: existing.removedAt.toISOString(),
        };
      }

      const now = await databaseNow(tx);
      const updated = await tx.acceptedAnswer.update({
        where: { id: existing.id },
        data: { removedAt: now },
        select: {
          id: true,
          removedAt: true,
        },
      });

      await auditFamilyEvent(tx, account.id, updated.id, "ACCEPTED_ANSWER_REMOVE");

      return {
        answerId: updated.id,
        removedAt: (updated.removedAt ?? now).toISOString(),
      };
    },
  );
}

function parseNoteText(body: Record<string, unknown>): string {
  const raw = body.text;
  if (typeof raw !== "string" || raw.includes("\0")) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "INVALID_NOTE" } });
  }
  const text = raw.trim();
  if (!text) throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "NOTE_REQUIRED" } });
  if ([...text].length > 240) throw new ApiProblem(422, "INVALID_INPUT", { fields: { text: "NOTE_TOO_LONG" } });
  return text;
}

async function requireSubmittedAttempt(tx: Prisma.TransactionClient, familyId: string, attemptId: string) {
  const attempt = await tx.attempt.findFirst({
    where: { id: attemptId, familyId },
    select: { id: true, learnerId: true, paperVersionId: true, status: true },
  });
  if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
  if (attempt.status === "IN_PROGRESS") {
    throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED", {
      current: { attemptId: attempt.id, status: attempt.status },
    });
  }
  return attempt;
}

/** Publish an encouraging note from review, separately from grading (FR-23). */
export function publishReviewNote(
  account: VerifiedAccount,
  attemptParam: string,
  body: Record<string, unknown>,
  key: string,
): Promise<ParentNoteSummary> {
  const attemptId = resourceId(attemptParam);
  const text = parseNoteText(body);

  return familyCommand<ParentNoteSummary>(
    account,
    { action: "REVIEW_NOTE_PUBLISH", key, input: { attemptId, text } },
    async (tx, member) => {
      const attempt = await requireSubmittedAttempt(tx, member.familyId, attemptId);
      const publishedAt = await databaseNow(tx);
      const note = await tx.parentNote.create({
        data: {
          familyId: member.familyId,
          learnerId: attempt.learnerId,
          attemptId: attempt.id,
          authorAccountId: account.id,
          text,
          publishedAt,
        },
        select: { id: true, text: true, publishedAt: true },
      });
      await auditFamilyEvent(tx, account.id, attempt.id, "REVIEW_NOTE_PUBLISH");
      return { noteId: note.id, text: note.text, publishedAt: note.publishedAt.toISOString() };
    },
  );
}

/** Assign one question from a submitted attempt to the learner's retry queue (FR-23, OQ-08). */
export function assignRetryQuestion(
  account: VerifiedAccount,
  attemptParam: string,
  questionParam: string,
  key: string,
): Promise<RetryAssignmentResponse> {
  const attemptId = resourceId(attemptParam);
  const questionId = resourceId(questionParam);

  return familyCommand<RetryAssignmentResponse>(
    account,
    { action: "RETRY_ASSIGN", key, input: { attemptId, questionId } },
    async (tx, member) => {
      const attempt = await requireSubmittedAttempt(tx, member.familyId, attemptId);
      const placement = await tx.paperQuestion.findUnique({
        where: {
          paperVersionId_questionVersionId: {
            paperVersionId: attempt.paperVersionId,
            questionVersionId: questionId,
          },
        },
        select: { questionVersionId: true },
      });
      if (!placement) throw new ApiProblem(404, "NOT_FOUND");

      const now = await databaseNow(tx);
      const assigned = await assignRetryQuestionInTransaction(
        tx,
        { familyId: member.familyId, learnerId: attempt.learnerId, attemptId: attempt.id, now, accountId: account.id },
        questionId,
      );
      await auditFamilyEvent(tx, account.id, attempt.id, "RETRY_ASSIGN");
      return {
        retryItemId: assigned.retryItemId,
        questionId,
        dueAt: assigned.dueAt.toISOString(),
        status: assigned.status,
      };
    },
  );
}

/** Every published note still shown on a learner's Home, newest first (FR-23, FR-25). */
export function listLearnerHomeNotes(
  account: VerifiedAccount,
  learnerParam: string,
): Promise<HomeNote[]> {
  const learnerId = resourceId(learnerParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const rows = await tx.parentNote.findMany({
      where: { familyId: member.familyId, learnerId, hiddenFromHomeAt: null },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        text: true,
        publishedAt: true,
        attempt: {
          select: {
            paper: { select: { competitionCode: true } },
            paperVersion: { select: { grade: true, round: true, title: true, number: true } },
          },
        },
      },
    });
    return rows.map((row) => ({
      noteId: row.id,
      text: row.text,
      publishedAt: row.publishedAt.toISOString(),
      paper: { competitionCode: row.attempt.paper.competitionCode, ...row.attempt.paperVersion },
    }));
  });
}

/** Remove a note from the learner's Home. The note stays in the parent's review. */
export function hideLearnerHomeNote(
  account: VerifiedAccount,
  learnerParam: string,
  noteParam: string,
): Promise<{ noteId: string }> {
  const learnerId = resourceId(learnerParam);
  const noteId = resourceId(noteParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id, true);
    const where = { id: noteId, familyId: member.familyId, learnerId };
    const note = await tx.parentNote.findFirst({ where, select: { hiddenFromHomeAt: true } });
    if (!note) throw new ApiProblem(404, "NOT_FOUND");
    if (!note.hiddenFromHomeAt) {
      await tx.parentNote.updateMany({ where, data: { hiddenFromHomeAt: await databaseNow(tx) } });
    }
    return { noteId };
  });
}
