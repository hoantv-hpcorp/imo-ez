import "server-only";

import { databaseNow } from "./attempts";
import { withWorkerTransaction } from "./database";
import { finalizeAttemptInTransaction } from "./grading";

export type MockExpirySweepResult = {
  scanned: number;
  finalized: number;
  alreadyFinalized: number;
  remaining: number;
  serverNow: string;
};

type OverdueCandidate = {
  id: string;
  family_id: string;
};

/**
 * Bounded batch sweep for overdue Mock Exams using the narrow imo_worker login
 * and the exact same finalization service as manual submit.
 */
export async function sweepOverdueMockExams(options?: { batchSize?: number }): Promise<MockExpirySweepResult> {
  const rawBatch = options?.batchSize ?? 50;
  const batchSize = Math.max(1, Math.min(100, Math.floor(rawBatch)));

  const { candidates, hasMore, serverNow } = await withWorkerTransaction(async (tx) => {
    const now = await databaseNow(tx);
    const rows = await tx.$queryRaw<OverdueCandidate[]>`
      select id, family_id
      from imo_private.attempts
      where status = 'IN_PROGRESS'
        and mode = 'MOCK'
        and deadline_at is not null
        and deadline_at <= clock_timestamp()
      order by deadline_at asc
      limit ${batchSize + 1}
    `;
    return {
      candidates: rows.slice(0, batchSize),
      hasMore: rows.length > batchSize,
      serverNow: now,
    };
  });

  let finalized = 0;
  let alreadyFinalized = 0;

  for (const candidate of candidates) {
    const outcome = await withWorkerTransaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string; status: string }[]>`
        select id, status
        from imo_private.attempts
        where id = ${candidate.id}::uuid
          and family_id = ${candidate.family_id}::uuid
          and status = 'IN_PROGRESS'
          and mode = 'MOCK'
          and deadline_at is not null
          and deadline_at <= clock_timestamp()
        for update skip locked
      `;
      if (!locked) return "skipped" as const;

      await finalizeAttemptInTransaction(tx, {
        attemptId: candidate.id,
        familyId: candidate.family_id,
        reason: "DEADLINE",
      });
      return "finalized" as const;
    });

    if (outcome === "finalized") finalized += 1;
    else alreadyFinalized += 1;
  }

  return {
    scanned: candidates.length,
    finalized,
    alreadyFinalized,
    remaining: hasMore ? 1 : 0,
    serverNow: serverNow.toISOString(),
  };
}
