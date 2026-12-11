import "server-only";

import type { Prisma, RetryItemStatus } from "@/generated/prisma/client";

// Retry queue rules (FR-23, OQ-08). Keep one item per learner and question version. Record
// automatic and manual sources separately. A source belongs to the item's current cycle; a
// graduated or removed item reopens in a new cycle with a fresh streak and keeps its butterfly.

type QueueScope = {
  familyId: string;
  learnerId: string;
  attemptId: string;
  now: Date;
};

type LockedItem = {
  id: string;
  status: RetryItemStatus;
  cycle: number;
  questionVersionId: string;
};

async function ensureLockedItems(
  tx: Prisma.TransactionClient,
  scope: Omit<QueueScope, "attemptId">,
  questionIds: readonly string[],
  manualPriority: boolean,
): Promise<{ items: Map<string, LockedItem>; created: Set<string> }> {
  const created = new Set<string>();
  for (const questionVersionId of questionIds) {
    const inserted = await tx.retryItem.createMany({
      data: [{
        familyId: scope.familyId,
        learnerId: scope.learnerId,
        questionVersionId,
        status: "ACTIVE",
        cycle: 1,
        manualPriority,
        enteredAt: scope.now,
        dueAt: scope.now,
        updatedAt: scope.now,
      }],
      skipDuplicates: true,
    });
    if (inserted.count === 1) created.add(questionVersionId);
  }

  const rows = await tx.$queryRaw<{ id: string; status: RetryItemStatus; cycle: number; question_version_id: string }[]>`
    select id, status, cycle, question_version_id
    from imo_private.retry_items
    where learner_id = ${scope.learnerId}::uuid
      and family_id = ${scope.familyId}::uuid
      and question_version_id = any(${[...questionIds]}::uuid[])
    order by id
    for update
  `;
  const items = new Map<string, LockedItem>(rows.map((row) => [row.question_version_id, {
    id: row.id,
    status: row.status,
    cycle: row.cycle,
    questionVersionId: row.question_version_id,
  }]));
  return { items, created };
}

async function reopenItem(
  tx: Prisma.TransactionClient,
  item: LockedItem,
  now: Date,
  manualPriority: boolean,
): Promise<number> {
  const cycle = item.cycle + 1;
  await tx.retryItem.update({
    where: { id: item.id },
    data: {
      status: "ACTIVE",
      cycle,
      manualPriority,
      enteredAt: now,
      dueAt: now,
      correctStreak: 0,
      streakDay: null,
      coachedDay: null,
      updatedAt: now,
    },
  });
  return cycle;
}

/**
 * Queue questions that qualify from a submitted attempt. An active item keeps its streak and due
 * date. A graduated or removed item reopens with a fresh streak and is due immediately.
 * Returns the number of items that became active through this call.
 */
export async function addAutomaticRetrySources(
  tx: Prisma.TransactionClient,
  scope: QueueScope,
  questionIds: readonly string[],
): Promise<number> {
  if (questionIds.length === 0) return 0;
  const { items, created } = await ensureLockedItems(tx, scope, questionIds, false);
  const existing = await tx.retrySource.findMany({
    where: {
      familyId: scope.familyId,
      kind: "AUTOMATIC",
      attemptId: scope.attemptId,
      retryItemId: { in: [...items.values()].map((item) => item.id) },
    },
    select: { retryItemId: true },
  });
  const sourced = new Set(existing.map((row) => row.retryItemId));

  let activated = 0;
  const rows: Prisma.RetrySourceCreateManyInput[] = [];
  for (const questionId of questionIds) {
    const item = items.get(questionId);
    if (!item || sourced.has(item.id)) continue;
    let cycle = item.cycle;
    if (created.has(questionId)) {
      activated += 1;
    } else if (item.status !== "ACTIVE") {
      cycle = await reopenItem(tx, item, scope.now, false);
      activated += 1;
    }
    rows.push({
      retryItemId: item.id,
      kind: "AUTOMATIC",
      attemptId: scope.attemptId,
      familyId: scope.familyId,
      cycle,
      createdAt: scope.now,
    });
  }
  if (rows.length > 0) await tx.retrySource.createMany({ data: rows });
  return activated;
}

/**
 * Remove this attempt's automatic sources for questions that no longer qualify. An active item
 * that loses its last source in the current cycle, with no manual assignment, leaves the queue.
 */
export async function removeAutomaticRetrySources(
  tx: Prisma.TransactionClient,
  scope: QueueScope,
  questionIds: readonly string[],
): Promise<void> {
  if (questionIds.length === 0) return;
  const sources = await tx.retrySource.findMany({
    where: {
      familyId: scope.familyId,
      kind: "AUTOMATIC",
      attemptId: scope.attemptId,
      retryItem: { learnerId: scope.learnerId, questionVersionId: { in: [...questionIds] } },
    },
    select: { retryItemId: true },
  });
  if (sources.length === 0) return;
  const itemIds = sources.map((row) => row.retryItemId);

  await tx.$queryRaw`
    select id from imo_private.retry_items
    where id = any(${itemIds}::uuid[]) and family_id = ${scope.familyId}::uuid
    order by id
    for update
  `;
  await tx.retrySource.deleteMany({
    where: {
      familyId: scope.familyId,
      kind: "AUTOMATIC",
      attemptId: scope.attemptId,
      retryItemId: { in: itemIds },
    },
  });

  const items = await tx.retryItem.findMany({
    where: { id: { in: itemIds }, familyId: scope.familyId, status: "ACTIVE" },
    select: { id: true, cycle: true, sources: { select: { cycle: true } } },
  });
  for (const item of items) {
    if (item.sources.some((source) => source.cycle === item.cycle)) continue;
    await tx.retryItem.update({
      where: { id: item.id },
      data: { status: "INACTIVE", manualPriority: false, updatedAt: scope.now },
    });
  }
}

/** Reconcile automatic retry against one attempt's committed effective verdicts. */
export async function reconcileAttemptRetry(
  tx: Prisma.TransactionClient,
  scope: QueueScope,
  verdicts: ReadonlyMap<string, "CORRECT" | "INCORRECT" | "BLANK" | "INVALID">,
): Promise<void> {
  const qualifying: string[] = [];
  const cleared: string[] = [];
  for (const [questionId, verdict] of verdicts) {
    if (verdict === "CORRECT") cleared.push(questionId);
    else qualifying.push(questionId);
  }
  await removeAutomaticRetrySources(tx, scope, cleared);
  await addAutomaticRetrySources(tx, scope, qualifying);
}

/**
 * Parent assignment of one question from a submitted attempt. The item gains manual priority and
 * is due immediately. An active item keeps its streak and the distinct-day rule; a graduated or
 * removed item reopens with a fresh streak.
 */
export async function assignRetryQuestionInTransaction(
  tx: Prisma.TransactionClient,
  scope: QueueScope & { accountId: string },
  questionId: string,
): Promise<{ retryItemId: string; dueAt: Date; status: RetryItemStatus }> {
  const { items, created } = await ensureLockedItems(tx, scope, [questionId], true);
  const item = items.get(questionId);
  if (!item) throw new Error("Retry item was not created");

  let cycle = item.cycle;
  if (!created.has(questionId)) {
    if (item.status !== "ACTIVE") {
      cycle = await reopenItem(tx, item, scope.now, true);
    } else {
      await tx.retryItem.update({
        where: { id: item.id },
        data: { manualPriority: true, dueAt: scope.now, updatedAt: scope.now },
      });
    }
  }

  const key = { retryItemId: item.id, kind: "MANUAL" as const, attemptId: scope.attemptId };
  const source = await tx.retrySource.findUnique({
    where: { retryItemId_kind_attemptId: key },
    select: { cycle: true },
  });
  if (source) {
    await tx.retrySource.update({
      where: { retryItemId_kind_attemptId: key },
      data: { cycle, assignedByAccountId: scope.accountId, createdAt: scope.now },
    });
  } else {
    await tx.retrySource.create({
      data: { ...key, familyId: scope.familyId, cycle, assignedByAccountId: scope.accountId, createdAt: scope.now },
    });
  }

  return { retryItemId: item.id, dueAt: scope.now, status: "ACTIVE" };
}

/** Number of this attempt's questions currently queued through its automatic sources. */
export async function countAttemptRetryEntries(
  tx: Prisma.TransactionClient,
  familyId: string,
  attemptId: string,
): Promise<number> {
  const sources = await tx.retrySource.findMany({
    where: { familyId, attemptId, kind: "AUTOMATIC", retryItem: { status: "ACTIVE" } },
    select: { cycle: true, retryItem: { select: { cycle: true } } },
  });
  return sources.filter((source) => source.cycle === source.retryItem.cycle).length;
}
