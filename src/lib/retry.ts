import "server-only";

import type { Prisma, RetrySourceKind } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow, isRecord, parseHints, parseOptions } from "./attempts";
import { requireMembership } from "./family";
import { familyCommand, inputId, resourceId } from "./family-commands";
import { gradeQuestionResponse, normalizeFreeText, toCents } from "./grading";
import type {
  AidResult,
  AttemptAnswerValue,
  AttemptChoiceOption,
  AttemptFigure,
  AttemptMediaRef,
  RetryAnswerResponse,
  RetryHint,
  RetryQuestion,
  RetrySessionResponse,
} from "./paper-types";
import { nextStudyDayStart, studyDateOf, studyDateText, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";
import { withAccountTransaction } from "./database";

const sessionSize = 5;

type MediaRow = {
  purpose: string;
  position: number;
  assetId: string;
  altText: string | null;
  essential: boolean;
  asset: { width: number | null; height: number | null };
};

const questionMediaSelect = {
  purpose: true,
  position: true,
  assetId: true,
  altText: true,
  essential: true,
  asset: { select: { width: true, height: true } },
} as const;

function mediaRef(row: MediaRow): AttemptMediaRef {
  return {
    mediaId: row.assetId,
    width: row.asset.width,
    height: row.asset.height,
    altText: row.altText,
    essential: row.essential,
  };
}

function hintFor(content: unknown, media: MediaRow[], step: number): RetryHint | null {
  if (step < 1) return null;
  const hints = parseHints(isRecord(content) ? content.hints : undefined);
  const hint = hints[Math.min(step, hints.length) - 1];
  if (!hint) return null;
  const audio = hint.mediaPosition == null
    ? undefined
    : media.find((row) => row.purpose === "HINT_AUDIO" && row.position === hint.mediaPosition);
  return {
    step: Math.min(step, hints.length),
    text: hint.text,
    language: hint.language,
    audioMediaId: audio?.assetId ?? null,
  };
}

function hintCount(content: unknown): number {
  return parseHints(isRecord(content) ? content.hints : undefined).length;
}

type StoredSolution = {
  text: string | null;
  video: { url: string; title: string | null; channel: string | null } | null;
};

function parseSolution(raw: unknown): StoredSolution {
  if (!isRecord(raw)) return { text: null, video: null };
  const text = typeof raw.text === "string" && raw.text.trim() ? raw.text : null;
  const rawVideo = isRecord(raw.video) ? raw.video : null;
  const url = rawVideo && typeof rawVideo.url === "string" && rawVideo.url.trim() ? rawVideo.url.trim() : null;
  return {
    text,
    video: url
      ? {
        url,
        title: typeof rawVideo?.title === "string" ? rawVideo.title : null,
        channel: typeof rawVideo?.channel === "string" ? rawVideo.channel : null,
      }
      : null,
  };
}

async function readRetrySolution(
  tx: Prisma.TransactionClient,
  sessionId: string,
  questionId: string,
): Promise<{ eligible: boolean; solution: StoredSolution } | null> {
  const [row] = await tx.$queryRaw<{ eligible: boolean; solution: unknown }[]>`
    select eligible, solution from imo_private.retry_session_solution(${sessionId}::uuid, ${questionId}::uuid)
  `;
  if (!row) return null;
  return { eligible: row.eligible, solution: parseSolution(row.solution) };
}

function usable(solution: StoredSolution): boolean {
  return Boolean(solution.text || solution.video);
}

type SourceRow = { kind: RetrySourceKind; attemptId: string; cycle: number; createdAt: Date };

function originSource(sources: SourceRow[], cycle: number): SourceRow | null {
  const current = sources.filter((source) => source.cycle === cycle);
  const pool = current.length > 0 ? current : sources;
  const sorted = [...pool].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "MANUAL" ? -1 : 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
  return sorted[0] ?? null;
}

function retryQuestionFrom(
  qv: { id: string; type: "CHOICE" | "TEXT"; topic: string; content: unknown; media: MediaRow[] },
  details: {
    retryItemId: string;
    position: number;
    parentAssigned: boolean;
    origin: RetryQuestion["origin"];
    coached: boolean;
  },
): RetryQuestion {
  const content = isRecord(qv.content) ? qv.content : {};
  const figures: AttemptFigure[] = [];
  const optionMedia = new Map<number, AttemptMediaRef>();
  for (const row of qv.media) {
    if (row.purpose === "QUESTION_SNAPSHOT" || row.purpose === "FIGURE") {
      figures.push({ ...mediaRef(row), purpose: row.purpose, position: row.position });
    } else if (row.purpose === "OPTION") {
      optionMedia.set(row.position, mediaRef(row));
    }
  }
  figures.sort((a, b) => {
    if (a.purpose !== b.purpose) return a.purpose === "QUESTION_SNAPSHOT" ? -1 : 1;
    return a.position - b.position;
  });
  const options: AttemptChoiceOption[] = qv.type === "CHOICE"
    ? parseOptions(content.options).map((opt) => ({
      id: opt.id,
      text: typeof opt.text === "string" ? opt.text : null,
      media: typeof opt.mediaPosition === "number" ? optionMedia.get(opt.mediaPosition) ?? null : null,
    }))
    : [];

  return {
    questionId: qv.id,
    retryItemId: details.retryItemId,
    position: details.position,
    type: qv.type,
    originalText: typeof content.originalText === "string" ? content.originalText : "",
    figures,
    options,
    parentAssigned: details.parentAssigned,
    origin: details.origin,
    state: { completed: false, incorrect: false, revealed: false, coached: details.coached, hint: null },
  };
}

async function requireLearner(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
}

async function nextDueAfter(tx: Prisma.TransactionClient, familyId: string, learnerId: string, now: Date) {
  const next = await tx.retryItem.findFirst({
    where: { familyId, learnerId, status: "ACTIVE", dueAt: { gt: now } },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    select: { dueAt: true },
  });
  return next ? next.dueAt.toISOString() : null;
}

/**
 * Start a retry session with up to five due items: parent-assigned first, then earliest due
 * time and oldest queue entry (FR-24, OQ-08).
 */
export function startRetrySession(
  account: VerifiedAccount,
  learnerParam: string,
  key: string,
): Promise<RetrySessionResponse> {
  const learnerId = resourceId(learnerParam);

  return familyCommand<RetrySessionResponse>(
    account,
    { action: "RETRY_SESSION_START", key, input: { learnerId } },
    async (tx, member) => {
      await requireLearner(tx, member.familyId, learnerId);
      const now = await databaseNow(tx);
      const today = studyDateOf(now);

      const due = await tx.retryItem.findMany({
        where: { familyId: member.familyId, learnerId, status: "ACTIVE", dueAt: { lte: now } },
        orderBy: [{ manualPriority: "desc" }, { dueAt: "asc" }, { enteredAt: "asc" }, { id: "asc" }],
        take: sessionSize,
        select: {
          id: true,
          cycle: true,
          manualPriority: true,
          coachedDay: true,
          questionVersionId: true,
          sources: { select: { kind: true, attemptId: true, cycle: true, createdAt: true } },
        },
      });

      if (due.length === 0) {
        const nextDueAt = await nextDueAfter(tx, member.familyId, learnerId, now);
        return {
          sessionId: null,
          studyDate: today,
          questions: [],
          nextDueAt,
          queueState: nextDueAt ? "SCHEDULED" : "EMPTY",
        };
      }

      const picked = due.flatMap((item) => {
        const source = originSource(item.sources, item.cycle);
        return source ? [{ item, source }] : [];
      });
      const attemptIds = [...new Set(picked.map(({ source }) => source.attemptId))];
      const attempts = await tx.attempt.findMany({
        where: { id: { in: attemptIds }, familyId: member.familyId },
        select: {
          id: true,
          paperVersionId: true,
          paperVersion: {
            select: {
              grade: true,
              year: true,
              round: true,
              title: true,
              number: true,
              durationMinutes: true,
              paper: { select: { competitionCode: true } },
            },
          },
        },
      });
      const attemptById = new Map(attempts.map((attempt) => [attempt.id, attempt]));
      const placements = await tx.paperQuestion.findMany({
        where: {
          paperVersionId: { in: [...new Set(attempts.map((attempt) => attempt.paperVersionId))] },
          questionVersionId: { in: picked.map(({ item }) => item.questionVersionId) },
        },
        select: { paperVersionId: true, questionVersionId: true, position: true },
      });
      const positionOf = new Map(placements.map((row) => [`${row.paperVersionId}:${row.questionVersionId}`, row.position]));
      const versions = await tx.questionVersion.findMany({
        where: { id: { in: picked.map(({ item }) => item.questionVersionId) } },
        select: {
          id: true,
          type: true,
          topic: true,
          content: true,
          media: {
            where: { purpose: { in: ["QUESTION_SNAPSHOT", "FIGURE", "OPTION"] } },
            orderBy: [{ purpose: "asc" }, { position: "asc" }],
            select: questionMediaSelect,
          },
        },
      });
      const versionById = new Map(versions.map((qv) => [qv.id, qv]));

      const session = await tx.retrySession.create({
        data: {
          familyId: member.familyId,
          learnerId,
          studyDate: studyDateValue(today),
          createdByAccountId: account.id,
          createdAt: now,
        },
        select: { id: true },
      });

      const questions: RetryQuestion[] = [];
      const sessionItems: Prisma.RetrySessionItemCreateManyInput[] = [];
      for (const { item, source } of picked) {
        const attempt = attemptById.get(source.attemptId);
        const qv = versionById.get(item.questionVersionId);
        if (!attempt || !qv) continue;
        const position = questions.length + 1;
        sessionItems.push({
          sessionId: session.id,
          retryItemId: item.id,
          familyId: member.familyId,
          questionVersionId: qv.id,
          position,
          sourceAttemptId: attempt.id,
          parentAssigned: item.manualPriority,
        });
        questions.push(retryQuestionFrom(qv, {
          retryItemId: item.id,
          position,
          parentAssigned: item.manualPriority,
          coached: item.coachedDay != null && studyDateText(item.coachedDay) === today,
          origin: {
            attemptId: attempt.id,
            paper: {
              competitionCode: attempt.paperVersion.paper.competitionCode,
              grade: attempt.paperVersion.grade,
              year: attempt.paperVersion.year,
              round: attempt.paperVersion.round,
              title: attempt.paperVersion.title,
              number: attempt.paperVersion.number,
              durationMinutes: attempt.paperVersion.durationMinutes,
            },
            number: positionOf.get(`${attempt.paperVersionId}:${qv.id}`) ?? 0,
            topic: qv.topic,
          },
        }));
      }
      if (sessionItems.length > 0) await tx.retrySessionItem.createMany({ data: sessionItems });

      return {
        sessionId: session.id,
        studyDate: today,
        questions,
        nextDueAt: await nextDueAfter(tx, member.familyId, learnerId, now),
        queueState: "DUE",
      };
    },
  );
}

function parseRetryAnswer(body: Record<string, unknown>): { questionId: string; answer: AttemptAnswerValue } {
  const questionId = inputId(body.questionId, "questionId");
  const raw = body.answer;
  if (isRecord(raw) && typeof raw.optionId === "string" && Object.keys(raw).length === 1) {
    const optionId = raw.optionId.trim();
    if (optionId && optionId.length <= 32) return { questionId, answer: { optionId } };
  } else if (isRecord(raw) && typeof raw.text === "string" && Object.keys(raw).length === 1) {
    if (raw.text.trim() && !raw.text.includes("\0") && [...raw.text].length <= 200) {
      return { questionId, answer: { text: raw.text } };
    }
    throw new ApiProblem(422, "INVALID_INPUT", {
      fields: { answer: raw.text.trim() ? "ANSWER_TOO_LONG" : "ANSWER_REQUIRED" },
    });
  }
  throw new ApiProblem(422, "INVALID_INPUT", { fields: { answer: "INVALID_ANSWER" } });
}

/**
 * Grade one retry response. An incorrect independent response resets the streak and keeps the
 * item due. An independent correct response counts once per study day, graduates on the second
 * consecutive study day, and otherwise schedules the item for the next study day. Responses after
 * a solution reveal that study day are coached practice and leave the streak unchanged.
 */
export function answerRetryQuestion(
  account: VerifiedAccount,
  sessionParam: string,
  body: Record<string, unknown>,
  key: string,
): Promise<RetryAnswerResponse> {
  const sessionId = resourceId(sessionParam);
  const { questionId, answer } = parseRetryAnswer(body);

  return familyCommand<RetryAnswerResponse>(
    account,
    { action: "RETRY_ANSWER", key, input: { sessionId, questionId, answer } },
    async (tx, member) => {
      const sessionItem = await tx.retrySessionItem.findFirst({
        where: { sessionId, familyId: member.familyId, questionVersionId: questionId },
        select: {
          retryItemId: true,
          hintStep: true,
          lastIncorrectAt: true,
          revealedAt: true,
          completedAt: true,
        },
      });
      if (!sessionItem) throw new ApiProblem(404, "NOT_FOUND");

      await tx.$queryRaw`
        select id from imo_private.retry_items
        where id = ${sessionItem.retryItemId}::uuid and family_id = ${member.familyId}::uuid
        for update
      `;
      const item = await tx.retryItem.findFirst({
        where: { id: sessionItem.retryItemId, familyId: member.familyId },
        select: {
          id: true,
          status: true,
          dueAt: true,
          correctStreak: true,
          streakDay: true,
          coachedDay: true,
          butterflyEarnedAt: true,
        },
      });
      if (!item) throw new ApiProblem(404, "NOT_FOUND");

      if (sessionItem.completedAt) {
        throw new ApiProblem(409, "RETRY_QUESTION_COMPLETE", {
          current: { questionId, completed: true, correctStreak: item.correctStreak, status: item.status },
        });
      }

      const qv = await tx.questionVersion.findUnique({
        where: { id: questionId },
        select: {
          id: true,
          type: true,
          points: true,
          answer: true,
          content: true,
          media: { where: { purpose: "HINT_AUDIO" }, select: questionMediaSelect },
        },
      });
      if (!qv) throw new ApiProblem(404, "NOT_FOUND");
      const content = isRecord(qv.content) ? qv.content : {};
      const validOptionIds = new Set(parseOptions(content.options).map((opt) => opt.id));
      if (qv.type === "CHOICE" ? !(answer && "optionId" in answer && validOptionIds.has(answer.optionId))
        : !(answer && "text" in answer)) {
        throw new ApiProblem(422, "INVALID_INPUT", { fields: { answer: "INVALID_ANSWER" } });
      }

      let accepted: Set<string> | undefined;
      if (qv.type === "TEXT") {
        const rows = await tx.acceptedAnswer.findMany({
          where: { familyId: member.familyId, questionVersionId: qv.id, removedAt: null },
          select: { normalizedText: true },
        });
        accepted = new Set(rows.map((row) => normalizeFreeText(row.normalizedText)));
      }
      const graded = gradeQuestionResponse(
        { type: qv.type, pointsCents: toCents(qv.points), canonicalAnswer: qv.answer, validOptionIds },
        answer && "optionId" in answer
          ? { optionId: answer.optionId, textAnswer: null }
          : { optionId: null, textAnswer: answer && "text" in answer ? answer.text : null },
        accepted,
      );
      const verdict = graded.verdict === "CORRECT" ? "CORRECT" as const : "INCORRECT" as const;

      const now = await databaseNow(tx);
      const today = studyDateOf(now);
      const active = item.status === "ACTIVE";
      const coached = !active
        || sessionItem.revealedAt != null
        || (item.coachedDay != null && studyDateText(item.coachedDay) === today);

      let correctStreak = item.correctStreak;
      let streakAdvanced = false;
      let graduated = false;
      let butterflyEarned = false;
      let hint: RetryHint | null = null;
      const itemUpdate: Prisma.RetryItemUpdateInput = { updatedAt: now };

      if (verdict === "INCORRECT") {
        if (!coached) {
          correctStreak = 0;
          itemUpdate.correctStreak = 0;
          itemUpdate.streakDay = null;
        }
        const hintStep = Math.min(sessionItem.hintStep + 1, hintCount(qv.content));
        hint = hintFor(qv.content, qv.media, hintStep);
        await tx.retrySessionItem.update({
          where: { sessionId_retryItemId: { sessionId, retryItemId: item.id } },
          data: { lastIncorrectAt: now, hintStep },
        });
      } else {
        await tx.retrySessionItem.update({
          where: { sessionId_retryItemId: { sessionId, retryItemId: item.id } },
          data: { completedAt: now },
        });
        const nextDay = nextStudyDayStart(now);
        if (coached || (item.streakDay != null && studyDateText(item.streakDay) === today)) {
          // Coached practice or a repeat on a counted study day cannot advance the streak.
          if (active && item.dueAt < nextDay) itemUpdate.dueAt = nextDay;
        } else {
          correctStreak = item.correctStreak + 1;
          streakAdvanced = true;
          itemUpdate.correctStreak = correctStreak;
          itemUpdate.streakDay = studyDateValue(today);
          if (correctStreak >= 2) {
            graduated = true;
            butterflyEarned = item.butterflyEarnedAt == null;
            itemUpdate.status = "GRADUATED";
            itemUpdate.graduatedAt = now;
            itemUpdate.manualPriority = false;
            if (butterflyEarned) itemUpdate.butterflyEarnedAt = now;
          } else {
            itemUpdate.dueAt = nextDay;
          }
        }
      }

      if (active) {
        await tx.retryItem.update({ where: { id: item.id }, data: itemUpdate });
      }

      await tx.retryResponse.create({
        data: {
          sessionId,
          retryItemId: item.id,
          familyId: member.familyId,
          questionVersionId: qv.id,
          optionId: answer && "optionId" in answer ? answer.optionId : null,
          textAnswer: answer && "text" in answer ? answer.text : null,
          verdict: graded.verdict === "CORRECT" ? "CORRECT" : graded.verdict === "INVALID" ? "INVALID" : "INCORRECT",
          coached,
          streakAfter: correctStreak,
          graduated,
          studyDate: studyDateValue(today),
          answeredAt: now,
        },
      });

      const incorrectSeen = verdict === "INCORRECT" || sessionItem.lastIncorrectAt != null;
      const solution = incorrectSeen ? await readRetrySolution(tx, sessionId, qv.id) : null;
      const current = await tx.retryItem.findUnique({
        where: { id: item.id },
        select: { status: true, dueAt: true },
      });

      return {
        questionId: qv.id,
        verdict,
        hint,
        solutionEligible: Boolean(solution?.eligible && usable(solution.solution)),
        coached,
        streakAdvanced,
        correctStreak,
        graduated,
        butterflyEarned,
        completed: verdict === "CORRECT",
        nextDueAt: current?.status === "ACTIVE" ? current.dueAt.toISOString() : null,
      };
    },
  );
}

type AidIntent = "OPEN" | "VIDEO_FALLBACK";

function parseAidRequest(body: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  const questionId = inputId(body.questionId, "questionId");
  if (body.attemptId !== undefined) fields.attemptId = "UNSUPPORTED_CONTEXT";
  if (body.retrySessionId === undefined) fields.retrySessionId = "REQUIRED";
  if (body.action !== "SOLUTION") fields.action = "UNSUPPORTED_ACTION";
  const intent = body.intent;
  if (intent !== "OPEN" && intent !== "VIDEO_FALLBACK") fields.intent = "UNSUPPORTED_INTENT";
  if (Object.keys(fields).length > 0) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  return { questionId, retrySessionId: inputId(body.retrySessionId, "retrySessionId"), intent: intent as AidIntent };
}

/**
 * Open the imported solution for a retry question after an incorrect response in the session
 * (FR-22, FR-24). Delivering content marks the question as coached for the rest of the session
 * and the study day. AI generation and the review context arrive with L2.
 */
export function openRetrySolution(
  account: VerifiedAccount,
  body: Record<string, unknown>,
  key: string,
): Promise<AidResult> {
  const { questionId, retrySessionId, intent } = parseAidRequest(body);

  return familyCommand<AidResult>(
    account,
    { action: "LEARNING_AID", key, input: { questionId, retrySessionId, action: "SOLUTION", intent } },
    async (tx, member) => {
      const sessionItem = await tx.retrySessionItem.findFirst({
        where: { sessionId: retrySessionId, familyId: member.familyId, questionVersionId: questionId },
        select: { retryItemId: true, revealedAt: true },
      });
      if (!sessionItem) throw new ApiProblem(404, "NOT_FOUND");
      const read = await readRetrySolution(tx, retrySessionId, questionId);
      if (!read) throw new ApiProblem(404, "NOT_FOUND");
      if (!read.eligible) throw new ApiProblem(409, "RETRY_SOLUTION_LOCKED");

      const { solution } = read;
      let result: AidResult;
      if (intent === "OPEN" && solution.video) {
        result = { kind: "VIDEO", video: solution.video, textAvailable: solution.text != null };
      } else if (solution.text) {
        const figures = await tx.questionMedia.findMany({
          where: { questionVersionId: questionId, purpose: { in: ["SOLUTION_SNAPSHOT", "SOLUTION_FIGURE"] } },
          orderBy: [{ purpose: "asc" }, { position: "asc" }],
          select: questionMediaSelect,
        });
        result = { kind: "WRITTEN", source: "IMPORTED", text: solution.text, language: "vi", figures: figures.map(mediaRef) };
      } else {
        return { kind: "UNAVAILABLE", code: "NO_SOLUTION" };
      }

      const now = await databaseNow(tx);
      if (!sessionItem.revealedAt) {
        await tx.retrySessionItem.update({
          where: { sessionId_retryItemId: { sessionId: retrySessionId, retryItemId: sessionItem.retryItemId } },
          data: { revealedAt: now },
        });
      }
      await tx.retryItem.updateMany({
        where: { id: sessionItem.retryItemId, familyId: member.familyId },
        data: { coachedDay: studyDateValue(studyDateOf(now)), updatedAt: now },
      });
      return result;
    },
  );
}

/** Due-item count for the child navigation and Home (FR-24). */
export function countDueRetryItems(account: VerifiedAccount, learnerParam: string): Promise<number> {
  const learnerId = resourceId(learnerParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const now = await databaseNow(tx);
    return tx.retryItem.count({
      where: { familyId: member.familyId, learnerId, status: "ACTIVE", dueAt: { lte: now } },
    });
  });
}
