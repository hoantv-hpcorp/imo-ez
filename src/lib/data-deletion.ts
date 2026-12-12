import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { familyCommand, resourceId } from "./family-commands";
import type { DeletionResult, HistoryDeletionResult, HistoryDeletionStatus } from "./settings-types";
import type { VerifiedAccount } from "./supabase";

/** Check the typed nickname inside the locked transaction, then delete through the ADMIN-only function. */
async function deleteData(tx: Prisma.TransactionClient, familyId: string, learnerId: string,
  confirmation: string, historyOnly: boolean) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { nickname: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
  if (confirmation !== learner.nickname) mismatch();
  const [row] = await tx.$queryRaw<{ history_revision: number; deleted_at: Date }[]>`
    select history_revision, deleted_at from imo_private.delete_learner_data(${learnerId}::uuid, ${historyOnly}::boolean)
  `;
  if (!row) throw new ApiProblem(403, "ADMIN_REQUIRED");
  return { historyRevision: row.history_revision, deletedAt: row.deleted_at.toISOString() };
}

function mismatch(): never {
  throw new ApiProblem(422, "INVALID_INPUT", { fields: { nicknameConfirmation: "NICKNAME_MISMATCH" } });
}

function confirmationOf(input: Record<string, unknown>) {
  const value = input.nicknameConfirmation;
  if (typeof value !== "string" || !value.trim() || value.length > 256) mismatch();
  return value.trim().normalize("NFC");
}

export function deleteLearner(account: VerifiedAccount, learnerParam: string, input: Record<string, unknown>, key: string) {
  const learnerId = resourceId(learnerParam);
  const confirmation = confirmationOf(input);
  return familyCommand<DeletionResult>(
    account,
    { action: "DELETE_LEARNER", admin: true, key, input: { learnerId, confirmation } },
    async (tx, member) => {
      const { deletedAt } = await deleteData(tx, member.familyId, learnerId, confirmation, false);
      return { learnerId, deletedAt };
    },
  );
}

export function deleteLearnerHistory(account: VerifiedAccount, learnerParam: string, input: Record<string, unknown>,
  key: string) {
  const learnerId = resourceId(learnerParam);
  const confirmation = confirmationOf(input);
  return familyCommand<HistoryDeletionResult>(
    account,
    { action: "DELETE_LEARNER_HISTORY", admin: true, key, input: { learnerId, confirmation } },
    async (tx, member) => ({ learnerId, ...await deleteData(tx, member.familyId, learnerId, confirmation, true) }),
  );
}

/** The latest history deletion receipt, for checking an uncertain result before retrying. */
export function getHistoryDeletion(account: VerifiedAccount, learnerParam: string): Promise<HistoryDeletionStatus> {
  const learnerId = resourceId(learnerParam);
  return withAccountTransaction(account, async (tx) => {
    const { familyId, role } = await requireMembership(tx, account.id);
    if (role !== "ADMIN") throw new ApiProblem(403, "ADMIN_REQUIRED");
    const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true } });
    if (!learner) throw new ApiProblem(404, "NOT_FOUND");
    const last = await tx.deletionRecord.findFirst({
      where: { familyId, learnerId, kind: "HISTORY" },
      orderBy: { deletedAt: "desc" },
      select: { deletedAt: true, historyRevision: true },
    });
    return {
      lastDeletion: last
        ? { deletedAt: last.deletedAt.toISOString(), historyRevision: last.historyRevision ?? 0 }
        : null,
    };
  });
}
