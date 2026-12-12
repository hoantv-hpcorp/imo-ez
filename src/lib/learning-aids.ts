import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { AidContentError, aiConfig, requestAidCompletion, type AidPrompt } from "./ai-provider";
import { ApiProblem } from "./app-api";
import { databaseNow, isRecord, parseOptions } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership, type Membership } from "./family";
import { familyCommand, inputId, resourceId } from "./family-commands";
import { gradeQuestionResponse } from "./grading";
import { downloadMediaDataUrl } from "./media";
import type {
  AidAction,
  AidIntent,
  AidRatingResponse,
  AidResult,
  AidSection,
  AidVideo,
  AidVote,
  AttemptMediaRef,
} from "./paper-types";
import { nextStudyDayStart, studyDateOf, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";

/** Fresh generations per account and study day, across both actions (FR-22). */
export const dailyGenerationLimit = 20;
// Longer than the provider timeout plus saving, shorter than a user's patience to retry.
const leaseMs = 70_000;
// The request answers PENDING after this wait, so the client can show its 20-second message.
const inlineWaitMs = Number(process.env.AI_INLINE_WAIT_MS) || 18_000;

type AidLanguage = AidPrompt["language"];
type Context = { attemptId: string; retrySessionId: null } | { attemptId: null; retrySessionId: string };

type StoredSolution = { text: string | null; video: AidVideo | null };

export function parseSolution(raw: unknown): StoredSolution {
  if (!isRecord(raw)) return { text: null, video: null };
  const text = typeof raw.text === "string" && raw.text.trim() ? raw.text : null;
  const video = isRecord(raw.video) ? raw.video : null;
  const url = typeof video?.url === "string" ? video.url.trim() : "";
  if (!video || !url) return { text, video: null };
  return {
    text,
    video: {
      url,
      title: typeof video.title === "string" ? video.title : null,
      channel: typeof video.channel === "string" ? video.channel : null,
      durationSeconds: typeof video.durationSeconds === "number" ? video.durationSeconds : null,
      timestamps: Array.isArray(video.timestamps)
        ? video.timestamps.flatMap((item) =>
          isRecord(item) && typeof item.seconds === "number" && typeof item.label === "string"
            ? [{ seconds: item.seconds, label: item.label }]
            : [])
        : [],
    },
  };
}

export async function readRetrySolution(tx: Prisma.TransactionClient, sessionId: string, questionId: string) {
  const [row] = await tx.$queryRaw<{ eligible: boolean; solution: unknown }[]>`
    select eligible, solution from imo_private.retry_session_solution(${sessionId}::uuid, ${questionId}::uuid)
  `;
  return row ? { eligible: row.eligible, solution: parseSolution(row.solution) } : null;
}

/** Whether **Cách giải** can lead anywhere for a question: imported content, saved AI or generation. */
export async function solutionAvailable(tx: Prisma.TransactionClient, questionId: string, solution: StoredSolution) {
  if (solution.text || solution.video || aiConfig()) return true;
  return Boolean(await tx.aiCacheEntry.findFirst({
    where: { questionVersionId: questionId, action: "SOLUTION" },
    select: { responseId: true },
  }));
}

// Every read, including cache hits and status checks, passes through here: the family must own
// a submitted attempt with the question, or a retry session with an incorrect response to it.
async function authorizeAid(tx: Prisma.TransactionClient, member: Membership, context: Context, questionId: string) {
  if (context.retrySessionId !== null) {
    const item = await tx.retrySessionItem.findFirst({
      where: { sessionId: context.retrySessionId, familyId: member.familyId, questionVersionId: questionId },
      select: { retryItemId: true, revealedAt: true, session: { select: { learnerId: true } } },
    });
    if (!item) throw new ApiProblem(404, "NOT_FOUND");
    const read = await readRetrySolution(tx, context.retrySessionId, questionId);
    if (!read) throw new ApiProblem(404, "NOT_FOUND");
    if (!read.eligible) throw new ApiProblem(409, "RETRY_SOLUTION_LOCKED");
    return { learnerId: item.session.learnerId, solution: read.solution, retryItem: item };
  }

  const attempt = await tx.attempt.findFirst({
    where: { id: context.attemptId, familyId: member.familyId },
    select: { learnerId: true, status: true },
  });
  if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
  if (attempt.status === "IN_PROGRESS") throw new ApiProblem(409, "ATTEMPT_NOT_SUBMITTED");
  const [row] = await tx.$queryRaw<{ solution: unknown }[]>`
    select solution from imo_private.review_question_solution(${context.attemptId}::uuid, ${questionId}::uuid)
  `;
  if (!row) throw new ApiProblem(404, "NOT_FOUND");
  return { learnerId: attempt.learnerId, solution: parseSolution(row.solution), retryItem: null };
}

type Access = Awaited<ReturnType<typeof authorizeAid>>;

// Showing solution content in a retry session makes that question coached practice for the
// rest of the session and the study day (FR-24).
async function markCoached(tx: Prisma.TransactionClient, member: Membership, context: Context, access: Access) {
  if (!context.retrySessionId || !access.retryItem) return;
  const now = await databaseNow(tx);
  const { retryItemId, revealedAt } = access.retryItem;
  if (!revealedAt) {
    await tx.retrySessionItem.update({
      where: { sessionId_retryItemId: { sessionId: context.retrySessionId, retryItemId } },
      data: { revealedAt: now },
    });
  }
  await tx.retryItem.updateMany({
    where: { id: retryItemId, familyId: member.familyId },
    data: { coachedDay: studyDateValue(studyDateOf(now)), updatedAt: now },
  });
}

async function aiResult(tx: Prisma.TransactionClient, accountId: string, responseId: string): Promise<AidResult> {
  const response = await tx.aiResponse.findUniqueOrThrow({
    where: { id: responseId },
    select: { sections: true, ratings: { where: { accountId }, select: { vote: true } } },
  });
  return {
    kind: "WRITTEN",
    source: "AI",
    responseId,
    sections: response.sections as unknown as AidSection[],
    vote: (response.ratings[0]?.vote as AidVote | undefined) ?? null,
  };
}

async function importedResult(tx: Prisma.TransactionClient, questionId: string, text: string): Promise<AidResult> {
  const rows = await tx.questionMedia.findMany({
    where: { questionVersionId: questionId, purpose: { in: ["SOLUTION_SNAPSHOT", "SOLUTION_FIGURE"] } },
    orderBy: [{ purpose: "asc" }, { position: "asc" }],
    select: { assetId: true, altText: true, essential: true, asset: { select: { width: true, height: true } } },
  });
  const figures: AttemptMediaRef[] = rows.map((row) => ({
    mediaId: row.assetId,
    width: row.asset.width,
    height: row.asset.height,
    altText: row.altText,
    essential: row.essential,
  }));
  return { kind: "WRITTEN", source: "IMPORTED", sections: [{ language: "vi", text }], figures };
}

type Reservation = { requestId: string; generationId: string | null };

// Join the in-flight generation for this cache key, or reserve a new one against the quota.
// Advisory locks serialize the key first and then the account.
async function reserveGeneration(
  tx: Prisma.TransactionClient,
  account: VerifiedAccount,
  member: Membership,
  context: Context,
  key: { questionVersionId: string; action: AidAction; language: AidLanguage },
): Promise<Reservation> {
  await lockKey(tx, key);
  const now = await databaseNow(tx);
  await tx.aiGeneration.updateMany({
    where: { ...key, status: "PENDING", expiresAt: { lt: now } },
    data: { status: "FAILED", failureCode: "EXPIRED", countsQuota: false },
  });

  let generation = await tx.aiGeneration.findFirst({ where: { ...key, status: "PENDING" }, select: { id: true } });
  let started: string | null = null;
  if (!generation) {
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${"ai-quota:" + account.id}, 0))`;
    const quotaDay = studyDateValue(studyDateOf(now));
    const used = await tx.aiGeneration.count({ where: { accountId: account.id, quotaDay, countsQuota: true } });
    if (used >= dailyGenerationLimit) {
      throw new ApiProblem(429, "AI_QUOTA_EXHAUSTED", { retryAt: nextStudyDayStart(now).toISOString() });
    }
    generation = await tx.aiGeneration.create({
      data: {
        ...key,
        accountId: account.id,
        quotaDay,
        createdAt: now,
        expiresAt: new Date(now.getTime() + leaseMs),
      },
      select: { id: true },
    });
    started = generation.id;
  }

  const request = await tx.aidRequest.create({
    data: {
      accountId: account.id,
      familyId: member.familyId,
      attemptId: context.attemptId,
      retrySessionId: context.retrySessionId,
      questionVersionId: key.questionVersionId,
      generationId: generation.id,
    },
    select: { id: true },
  });
  return { requestId: request.id, generationId: started };
}

async function lockKey(
  tx: Prisma.TransactionClient,
  key: { questionVersionId: string; action: string; language: string },
) {
  const lock = `ai-key:${key.questionVersionId}:${key.action}:${key.language}`;
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
}

async function loadPrompt(account: VerifiedAccount, generationId: string) {
  const source = await withAccountTransaction(account, async (tx) => {
    const generation = await tx.aiGeneration.findUniqueOrThrow({
      where: { id: generationId },
      select: { action: true, language: true, questionVersionId: true },
    });
    const question = await tx.questionVersion.findUniqueOrThrow({
      where: { id: generation.questionVersionId },
      select: {
        type: true,
        content: true,
        answer: true,
        media: {
          where: { purpose: { in: ["QUESTION_SNAPSHOT", "FIGURE", "OPTION"] } },
          orderBy: [{ purpose: "asc" }, { position: "asc" }],
          select: { purpose: true, position: true, asset: { select: { storageKey: true, contentType: true } } },
        },
      },
    });
    return { generation, question };
  });

  const { generation, question } = source;
  const content = isRecord(question.content) ? question.content : {};
  const images = await Promise.all(question.media.map(async (row) => ({
    purpose: row.purpose,
    position: row.position,
    data: await downloadMediaDataUrl(row.asset),
  })));
  const options = question.type === "CHOICE" ? parseOptions(content.options) : [];
  const prompt: AidPrompt = {
    action: generation.action as AidAction,
    language: generation.language as AidLanguage,
    questionText: typeof content.originalText === "string" ? content.originalText : "",
    options: options.map((option) => ({
      id: option.id,
      text: typeof option.text === "string" ? option.text : null,
      image: images.find((row) => row.purpose === "OPTION" && row.position === option.mediaPosition)?.data ?? null,
    })),
    figures: images.filter((row) => row.purpose !== "OPTION").map((row) => row.data),
  };
  return {
    prompt,
    questionVersionId: generation.questionVersionId,
    canonical: { type: question.type, answer: question.answer, optionIds: new Set(options.map((o) => o.id)) },
  };
}

// The canonical answer stays on the server: it only checks the generated final answer.
function matchesCanonical(
  canonical: { type: "CHOICE" | "TEXT"; answer: string; optionIds: Set<string> },
  finalAnswer: string,
) {
  const value = finalAnswer.trim();
  return gradeQuestionResponse(
    { type: canonical.type, pointsCents: BigInt(100), canonicalAnswer: canonical.answer, validOptionIds: canonical.optionIds },
    canonical.type === "CHOICE" ? { optionId: value, textAnswer: null } : { optionId: null, textAnswer: value },
  ).verdict === "CORRECT";
}

/**
 * Call the provider outside any transaction and publish only a valid result. A failure keeps the
 * current saved response, and a call the provider never answered is returned to the quota.
 */
async function runGeneration(account: VerifiedAccount, generationId: string): Promise<void> {
  let answered = false;
  try {
    const { prompt, questionVersionId, canonical } = await loadPrompt(account, generationId);
    const completion = await requestAidCompletion(prompt);
    answered = true;
    if (prompt.action === "SOLUTION" && !matchesCanonical(canonical, completion.finalAnswer)) {
      await failGeneration(account, generationId, "ANSWER_MISMATCH", true);
      return;
    }
    const key = { questionVersionId, action: prompt.action, language: prompt.language };
    await withAccountTransaction(account, async (tx) => {
      await lockKey(tx, key);
      const generation = await tx.aiGeneration.findFirst({ where: { id: generationId, status: "PENDING" } });
      if (!generation) return;
      const latest = await tx.aiResponse.aggregate({ where: key, _max: { version: true } });
      const response = await tx.aiResponse.create({
        data: {
          ...key,
          version: (latest._max.version ?? 0) + 1,
          sections: completion.sections,
          model: completion.model,
        },
        select: { id: true },
      });
      const now = await databaseNow(tx);
      await tx.aiCacheEntry.upsert({
        where: { questionVersionId_action_language: key },
        create: { ...key, responseId: response.id, updatedAt: now },
        update: { responseId: response.id, updatedAt: now },
      });
      await tx.aiGeneration.update({
        where: { id: generationId },
        data: { status: "COMPLETED", responseId: response.id },
      });
    });
  } catch (error) {
    const rejected = error instanceof AidContentError;
    console.error("AI generation failed", generationId, error instanceof Error ? error.name : "");
    await failGeneration(account, generationId, rejected ? "INVALID_RESPONSE" : "PROVIDER_ERROR", rejected || answered);
  }
}

async function failGeneration(account: VerifiedAccount, generationId: string, code: string, countsQuota: boolean) {
  await withAccountTransaction(account, (tx) => tx.aiGeneration.updateMany({
    where: { id: generationId, status: "PENDING" },
    data: { status: "FAILED", failureCode: code, countsQuota },
  }));
}

function parseContext(body: Record<string, unknown>): Context {
  const hasAttempt = body.attemptId !== undefined;
  if (hasAttempt === (body.retrySessionId !== undefined)) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { context: "ONE_CONTEXT_REQUIRED" } });
  }
  return hasAttempt
    ? { attemptId: inputId(body.attemptId, "attemptId"), retrySessionId: null }
    : { attemptId: null, retrySessionId: inputId(body.retrySessionId, "retrySessionId") };
}

function parseAidRequest(body: Record<string, unknown>) {
  const questionId = inputId(body.questionId, "questionId");
  const context = parseContext(body);
  const fields: Record<string, string> = {};
  const { action, intent } = body;
  if (action !== "EXPLAIN" && action !== "SOLUTION") fields.action = "UNSUPPORTED_ACTION";
  else if (action === "EXPLAIN" && context.retrySessionId) fields.action = "UNSUPPORTED_ACTION";
  if (intent !== "OPEN" && intent !== "VIDEO_FALLBACK" && intent !== "GENERATE" && intent !== "REGENERATE") {
    fields.intent = "UNSUPPORTED_INTENT";
  } else if (intent === "VIDEO_FALLBACK" && action === "EXPLAIN") {
    fields.intent = "UNSUPPORTED_INTENT";
  }
  if (Object.keys(fields).length > 0) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  return { questionId, context, action: action as AidAction, intent: intent as AidIntent };
}

export type AidOutcome = {
  result: AidResult;
  /** Set when this request started a generation that must keep running after the response. */
  job: Promise<void> | null;
};

/**
 * Open **Giải thích đề** or **Cách giải** from parent review or an eligible retry. Content order
 * for a solution is the imported video, imported text, saved AI text, then generation (FR-22).
 */
export async function openLearningAid(
  account: VerifiedAccount,
  body: Record<string, unknown>,
  key: string,
): Promise<AidOutcome> {
  const { questionId, context, action, intent } = parseAidRequest(body);
  let reserved: Reservation | null = null;
  let executed = false;

  const result = await familyCommand<AidResult>(
    account,
    { action: "LEARNING_AID", key, input: { questionId, ...context, action, intent } },
    async (tx, member) => {
      executed = true;
      const access = await authorizeAid(tx, member, context, questionId);
      const settings = await tx.learnerSettings.findUnique({
        where: { learnerId: access.learnerId },
        select: { aiLanguage: true },
      });
      const language = (settings?.aiLanguage ?? "VI") as AidLanguage;
      const saved = await tx.aiCacheEntry.findUnique({
        where: { questionVersionId_action_language: { questionVersionId: questionId, action, language } },
        select: { responseId: true },
      });
      const imported = action === "SOLUTION" ? access.solution : { text: null, video: null };

      const deliver = async (content: AidResult) => {
        if (action === "SOLUTION") await markCoached(tx, member, context, access);
        return content;
      };

      if (imported.video && intent === "OPEN") {
        const fallback = imported.text || saved ? "READ" as const : aiConfig() ? "GENERATE" as const : null;
        return deliver({ kind: "VIDEO", video: imported.video, fallback });
      }
      if (imported.text) return deliver(await importedResult(tx, questionId, imported.text));
      if (saved && intent !== "REGENERATE") return deliver(await aiResult(tx, account.id, saved.responseId));
      // After a playback failure, generation waits for the user to ask for it.
      if (intent === "VIDEO_FALLBACK" && aiConfig()) return { kind: "GENERATE_AVAILABLE" as const };
      if (!aiConfig()) return { kind: "UNAVAILABLE" as const, code: "AI_UNAVAILABLE" as const };

      reserved = await reserveGeneration(tx, account, member, context,
        { questionVersionId: questionId, action, language });
      return { kind: "PENDING" as const, requestId: reserved.requestId };
    },
  );

  // A replayed key returns its receipt, so access is checked again before delivery.
  if (!executed && result.kind !== "PENDING") {
    await withAccountTransaction(account, async (tx) => {
      await authorizeAid(tx, await requireMembership(tx, account.id), context, questionId);
    });
  }
  if (result.kind !== "PENDING") return { result, job: null };

  const generationId = (reserved as Reservation | null)?.generationId;
  const job = generationId ? runGeneration(account, generationId) : null;
  if (job) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([job, new Promise<void>((resolve) => { timer = setTimeout(resolve, inlineWaitMs); })]);
    clearTimeout(timer);
  }
  return { result: await readAidRequest(account, result.requestId), job };
}

/** Current result of a generation request, for pending work and timeout recovery. */
export function readAidRequest(account: VerifiedAccount, requestParam: string): Promise<AidResult> {
  const requestId = resourceId(requestParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id, true);
    const request = await tx.aidRequest.findFirst({
      where: { id: requestId, accountId: account.id, familyId: member.familyId },
      select: {
        attemptId: true,
        retrySessionId: true,
        questionVersionId: true,
        generation: {
          select: { action: true, status: true, responseId: true, failureCode: true, expiresAt: true },
        },
      },
    });
    if (!request) throw new ApiProblem(404, "NOT_FOUND");
    const context = (request.attemptId
      ? { attemptId: request.attemptId, retrySessionId: null }
      : { attemptId: null, retrySessionId: request.retrySessionId }) as Context;
    const access = await authorizeAid(tx, member, context, request.questionVersionId);
    const { generation } = request;

    if (generation.status === "COMPLETED" && generation.responseId) {
      if (generation.action === "SOLUTION") await markCoached(tx, member, context, access);
      return aiResult(tx, account.id, generation.responseId);
    }
    if (generation.status === "PENDING" && generation.expiresAt > await databaseNow(tx)) {
      return { kind: "PENDING" as const, requestId };
    }
    return {
      kind: "UNAVAILABLE" as const,
      code: generation.failureCode === "ANSWER_MISMATCH" ? "SOLUTION_INVALID" as const : "GENERATION_FAILED" as const,
    };
  });
}

/** One editable vote per account for each saved response version (FR-22). */
export function rateAidResponse(
  account: VerifiedAccount,
  responseParam: string,
  body: Record<string, unknown>,
  key: string,
): Promise<AidRatingResponse> {
  const responseId = resourceId(responseParam);
  const context = parseContext(body);
  const vote = body.vote;
  if (vote !== "UP" && vote !== "DOWN") {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { vote: "INVALID_VOTE" } });
  }

  return familyCommand<AidRatingResponse>(
    account,
    { action: "AID_RATING", key, input: { responseId, ...context, vote } },
    async (tx, member) => {
      const response = await tx.aiResponse.findUnique({
        where: { id: responseId },
        select: { questionVersionId: true, action: true, language: true },
      });
      if (!response) throw new ApiProblem(404, "NOT_FOUND");
      await authorizeAid(tx, member, context, response.questionVersionId);
      const now = await databaseNow(tx);
      await tx.aiRating.upsert({
        where: { responseId_accountId: { responseId, accountId: account.id } },
        create: {
          responseId,
          accountId: account.id,
          action: response.action,
          language: response.language,
          vote,
          updatedAt: now,
        },
        update: { vote, updatedAt: now },
      });
      return { responseId, vote, updatedAt: now.toISOString() };
    },
  );
}
