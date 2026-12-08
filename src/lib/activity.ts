import "server-only";

import { addQuestionActivityMs, computeAccruedDeltaMs } from "./activity-timing";
import { ApiProblem } from "./app-api";
import { attemptSelect, databaseNow, toSubmissionReceipt } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { inputId, resourceId } from "./family-commands";
import { finalizeAttemptInTransaction } from "./grading";
import type {
  AttemptActivityResponse,
  AttemptActivityState,
  SubmissionReceipt,
} from "./paper-types";
import type { VerifiedAccount } from "./supabase";

const validStates: readonly AttemptActivityState[] = ["FOREGROUND", "HIDDEN", "PAUSED"];

function parseActivityInput(body: Record<string, unknown>) {
  const fields: Record<string, string> = {};

  let clientSessionId = "";
  if (typeof body.clientSessionId !== "string") {
    fields.clientSessionId = "INVALID_SESSION_ID";
  } else {
    const trimmed = body.clientSessionId.trim();
    if (trimmed.length === 0 || trimmed.length > 128 || trimmed.includes("\0")) {
      fields.clientSessionId = "INVALID_SESSION_ID";
    } else {
      clientSessionId = trimmed;
    }
  }

  let sequence = 0;
  if (
    typeof body.sequence !== "number"
    || !Number.isInteger(body.sequence)
    || body.sequence < 0
    || body.sequence > 2_147_483_647
  ) {
    fields.sequence = "INVALID_SEQUENCE";
  } else {
    sequence = body.sequence;
  }

  let questionId = "";
  try {
    questionId = inputId(body.questionId, "questionId");
  } catch {
    fields.questionId = "INVALID_QUESTION_ID";
  }

  let state: AttemptActivityState = "FOREGROUND";
  if (typeof body.state !== "string" || !validStates.includes(body.state as AttemptActivityState)) {
    fields.state = "INVALID_STATE";
  } else {
    state = body.state as AttemptActivityState;
  }

  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  return { clientSessionId, sequence, questionId, state };
}

export async function recordAttemptActivity(
  account: VerifiedAccount,
  attemptParam: string,
  body: Record<string, unknown>,
): Promise<AttemptActivityResponse> {
  const attemptId = resourceId(attemptParam);
  const input = parseActivityInput(body);

  const outcome = await withAccountTransaction<
    { ok: true; response: AttemptActivityResponse } | { ok: false; finalized: SubmissionReceipt }
  >(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      select id from imo_private.attempts
      where id = ${attemptId}::uuid and family_id = ${member.familyId}::uuid
      for update
    `;
    const attempt = await tx.attempt.findFirst({
      where: { id: locked?.id ?? attemptId, familyId: member.familyId },
      select: attemptSelect,
    });
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
    if (attempt.status !== "IN_PROGRESS") {
      throw new ApiProblem(409, "ATTEMPT_FINALIZED", { current: toSubmissionReceipt(attempt) });
    }
    if (!locked) throw new ApiProblem(404, "NOT_FOUND");

    const now = await databaseNow(tx);
    if (attempt.mode === "MOCK" && attempt.deadlineAt != null && now >= attempt.deadlineAt) {
      const finalized = await finalizeAttemptInTransaction(tx, {
        attemptId: attempt.id,
        familyId: member.familyId,
        reason: "DEADLINE",
      });
      return { ok: false, finalized };
    }

    if (attempt.mode === "MOCK" && input.state === "PAUSED") {
      throw new ApiProblem(422, "INVALID_INPUT", { fields: { state: "PAUSE_UNAVAILABLE_FOR_MOCK" } });
    }

    const questionInPaper = await tx.paperQuestion.findUnique({
      where: {
        paperVersionId_questionVersionId: {
          paperVersionId: attempt.paperVersionId,
          questionVersionId: input.questionId,
        },
      },
      select: { questionVersionId: true },
    });
    if (!questionInPaper) {
      throw new ApiProblem(422, "INVALID_INPUT", { fields: { questionId: "UNKNOWN_QUESTION" } });
    }

    const existingSession = await tx.attemptActivitySession.findUnique({
      where: {
        attemptId_clientSessionId: {
          attemptId: attempt.id,
          clientSessionId: input.clientSessionId,
        },
      },
      select: { acceptedSequence: true },
    });

    if (existingSession && input.sequence <= existingSession.acceptedSequence) {
      return {
        ok: true,
        response: {
          acceptedSequence: existingSession.acceptedSequence,
          activeDurationSeconds: attempt.activeDurationSeconds,
          serverNow: now.toISOString(),
        },
      };
    }

    await tx.attemptActivitySession.upsert({
      where: {
        attemptId_clientSessionId: {
          attemptId: attempt.id,
          clientSessionId: input.clientSessionId,
        },
      },
      update: {
        acceptedSequence: input.sequence,
        updatedAt: now,
      },
      create: {
        attemptId: attempt.id,
        familyId: attempt.familyId,
        paperVersionId: attempt.paperVersionId,
        clientSessionId: input.clientSessionId,
        acceptedSequence: input.sequence,
        updatedAt: now,
      },
      select: { acceptedSequence: true },
    });

    const hasOpenInterval = Boolean(
      attempt.activeSessionId && attempt.activeQuestionId && attempt.lastActivityAt,
    );

    let nextActiveDurationMs = attempt.activeDurationMs;
    let nextActiveSessionId = attempt.activeSessionId;
    let nextActiveQuestionId = attempt.activeQuestionId;
    let nextLastActivityAt = attempt.lastActivityAt;

    if (input.state === "FOREGROUND") {
      // Single active interval per attempt: any prior foreground session's elapsed time
      // up to `now` is credited once, preventing double-counting across devices.
      if (hasOpenInterval && attempt.activeQuestionId) {
        const deltaMs = computeAccruedDeltaMs(attempt.lastActivityAt, now);
        if (deltaMs > 0) {
          await addQuestionActivityMs(tx, attempt, attempt.activeQuestionId, deltaMs, now);
          nextActiveDurationMs += deltaMs;
        }
      }
      nextActiveSessionId = input.clientSessionId;
      nextActiveQuestionId = input.questionId;
      nextLastActivityAt = now;
    } else if (input.state === "HIDDEN") {
      // Only close the open interval if this session currently owns it.
      if (hasOpenInterval && attempt.activeSessionId === input.clientSessionId && attempt.activeQuestionId) {
        const deltaMs = computeAccruedDeltaMs(attempt.lastActivityAt, now);
        if (deltaMs > 0) {
          await addQuestionActivityMs(tx, attempt, attempt.activeQuestionId, deltaMs, now);
          nextActiveDurationMs += deltaMs;
        }
        nextActiveSessionId = null;
        nextActiveQuestionId = null;
        nextLastActivityAt = null;
      }
    } else {
      // PAUSED (Practice only): explicitly closes the attempt's active interval.
      if (hasOpenInterval && attempt.activeQuestionId) {
        const deltaMs = computeAccruedDeltaMs(attempt.lastActivityAt, now);
        if (deltaMs > 0) {
          await addQuestionActivityMs(tx, attempt, attempt.activeQuestionId, deltaMs, now);
          nextActiveDurationMs += deltaMs;
        }
      }
      nextActiveSessionId = null;
      nextActiveQuestionId = null;
      nextLastActivityAt = null;
    }

    const nextActiveDurationSeconds = Math.floor(nextActiveDurationMs / 1000);
    const attemptChanged =
      nextActiveDurationMs !== attempt.activeDurationMs
      || nextActiveDurationSeconds !== attempt.activeDurationSeconds
      || nextActiveSessionId !== attempt.activeSessionId
      || nextActiveQuestionId !== attempt.activeQuestionId
      || (nextLastActivityAt?.getTime() ?? null) !== (attempt.lastActivityAt?.getTime() ?? null);

    if (attemptChanged) {
      await tx.attempt.update({
        where: { id: attempt.id },
        data: {
          activeDurationMs: nextActiveDurationMs,
          activeDurationSeconds: nextActiveDurationSeconds,
          activeSessionId: nextActiveSessionId,
          activeQuestionId: nextActiveQuestionId,
          lastActivityAt: nextLastActivityAt,
        },
        select: { id: true },
      });
    }

    return {
      ok: true,
      response: {
        acceptedSequence: input.sequence,
        activeDurationSeconds: nextActiveDurationSeconds,
        serverNow: now.toISOString(),
      },
    };
  });

  if (!outcome.ok) {
    throw new ApiProblem(409, "ATTEMPT_FINALIZED", { current: outcome.finalized });
  }
  return outcome.response;
}
