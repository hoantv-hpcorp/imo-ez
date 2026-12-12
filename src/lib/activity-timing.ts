import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { studyDateOf } from "./study-day";

/**
 * Maximum foreground duration credited to a single heartbeat interval.
 * Heartbeats fire roughly every 15s; capping at 30s tolerates brief network
 * jitter while preventing long gaps from accruing phantom time.
 */
export const MAX_ACTIVITY_GAP_MS = 30_000;

/**
 * If no signal reaches the server for longer than this threshold (e.g. abrupt
 * browser close or device sleep), the open interval is treated as abandoned
 * and accrues 0 ms when the learner later returns.
 */
export const STALE_ACTIVITY_GAP_MS = 45_000;

export function computeAccruedDeltaMs(lastActivityAt: Date | null, now: Date): number {
  if (!lastActivityAt) return 0;
  const rawMs = now.getTime() - lastActivityAt.getTime();
  if (rawMs <= 0 || rawMs > STALE_ACTIVITY_GAP_MS) return 0;
  return Math.min(rawMs, MAX_ACTIVITY_GAP_MS);
}

export type ActiveIntervalAttempt = {
  id: string;
  familyId: string;
  paperVersionId: string;
  activeDurationMs: number;
  activeDurationSeconds: number;
  activeSessionId: string | null;
  activeQuestionId: string | null;
  lastActivityAt: Date | null;
};

export async function addQuestionActivityMs(
  tx: Prisma.TransactionClient,
  attempt: Pick<ActiveIntervalAttempt, "id" | "familyId" | "paperVersionId">,
  questionVersionId: string,
  deltaMs: number,
  now: Date,
): Promise<void> {
  if (deltaMs <= 0) return;
  const existing = await tx.questionActivity.findUnique({
    where: {
      attemptId_questionVersionId: {
        attemptId: attempt.id,
        questionVersionId,
      },
    },
    select: { activeMs: true },
  });
  const nextMs = (existing?.activeMs ?? 0) + deltaMs;
  const nextSeconds = Math.floor(nextMs / 1000);

  await tx.questionActivity.upsert({
    where: {
      attemptId_questionVersionId: {
        attemptId: attempt.id,
        questionVersionId,
      },
    },
    update: {
      activeMs: nextMs,
      activeSeconds: nextSeconds,
      updatedAt: now,
    },
    create: {
      attemptId: attempt.id,
      familyId: attempt.familyId,
      paperVersionId: attempt.paperVersionId,
      questionVersionId,
      activeMs: nextMs,
      activeSeconds: nextSeconds,
      updatedAt: now,
    },
    select: { questionVersionId: true },
  });

  // Active paper time per study day feeds the parent dashboard (OQ-12). Intervals are capped at
  // MAX_ACTIVITY_GAP_MS, so crediting the whole interval to the day it closes is exact enough.
  await tx.$executeRaw`
    insert into imo_private.attempt_activity_days
      (attempt_id, study_date, family_id, paper_version_id, active_ms, updated_at)
    values (${attempt.id}::uuid, ${studyDateOf(now)}::date, ${attempt.familyId}::uuid,
      ${attempt.paperVersionId}::uuid, ${deltaMs}, ${now})
    on conflict (attempt_id, study_date) do update
      set active_ms = attempt_activity_days.active_ms + excluded.active_ms,
          updated_at = excluded.updated_at
  `;
}

/**
 * Closes any open foreground timing interval before an attempt transitions out
 * of IN_PROGRESS, returning the updated total active duration values to persist
 * on the attempt row in the same transaction.
 */
export async function closeActiveIntervalForFinalization(
  tx: Prisma.TransactionClient,
  attempt: ActiveIntervalAttempt,
  now: Date,
): Promise<{ activeDurationMs: number; activeDurationSeconds: number }> {
  if (!attempt.activeSessionId || !attempt.activeQuestionId || !attempt.lastActivityAt) {
    return {
      activeDurationMs: attempt.activeDurationMs,
      activeDurationSeconds: attempt.activeDurationSeconds,
    };
  }
  const deltaMs = computeAccruedDeltaMs(attempt.lastActivityAt, now);
  if (deltaMs > 0) {
    await addQuestionActivityMs(tx, attempt, attempt.activeQuestionId, deltaMs, now);
  }
  const nextDurationMs = attempt.activeDurationMs + deltaMs;
  return {
    activeDurationMs: nextDurationMs,
    activeDurationSeconds: Math.floor(nextDurationMs / 1000),
  };
}
