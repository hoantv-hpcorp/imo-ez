import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { auditFamilyEvent, resourceId } from "./family-commands";
import type { PaperAssignmentResponse } from "./paper-types";
import type { VerifiedAccount } from "./supabase";

/**
 * Assign a published paper to one learner (FR-08). Repeating the request returns the current
 * assignment, which stays until that learner next submits the paper.
 */
export function assignPaper(
  account: VerifiedAccount,
  learnerParam: string,
  paperParam: string,
): Promise<PaperAssignmentResponse> {
  const learnerId = resourceId(learnerParam);
  const paperId = resourceId(paperParam);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id, true);
    const learner = await tx.learner.findFirst({
      where: { id: learnerId, familyId: member.familyId },
      select: { id: true, grade: true },
    });
    if (!learner) throw new ApiProblem(404, "NOT_FOUND");

    const paper = await tx.paper.findFirst({
      where: { id: paperId, currentVersionId: { not: null } },
      select: { id: true, locked: true, currentVersion: { select: { grade: true } } },
    });
    if (!paper || !paper.currentVersion) throw new ApiProblem(404, "NOT_FOUND");
    if (paper.currentVersion.grade !== learner.grade) {
      throw new ApiProblem(422, "INVALID_INPUT", { fields: { paperId: "PAPER_NOT_ELIGIBLE" } });
    }
    if (paper.locked) {
      throw new ApiProblem(409, "PAPER_LOCKED", { current: { paperId: paper.id, locked: true } });
    }

    const open = await tx.paperAssignment.findFirst({
      where: { familyId: member.familyId, learnerId, paperId, fulfilledAt: null },
      select: { assignedAt: true },
    });
    if (open) return { paperId, assignedAt: open.assignedAt.toISOString() };

    const assignedAt = await databaseNow(tx);
    await tx.paperAssignment.create({
      data: {
        familyId: member.familyId,
        learnerId,
        paperId,
        assignedByAccountId: account.id,
        assignedAt,
      },
    });
    await auditFamilyEvent(tx, account.id, learnerId, "PAPER_ASSIGN");
    return { paperId, assignedAt: assignedAt.toISOString() };
  });
}

/** Clear the learner's open assignment for a paper when an attempt on it is submitted. */
export async function fulfillPaperAssignment(
  tx: Prisma.TransactionClient,
  attempt: { id: string; familyId: string; learnerId: string; paperId: string },
  submittedAt: Date,
): Promise<void> {
  await tx.paperAssignment.updateMany({
    where: {
      familyId: attempt.familyId,
      learnerId: attempt.learnerId,
      paperId: attempt.paperId,
      fulfilledAt: null,
    },
    data: { fulfilledAt: submittedAt, fulfilledAttemptId: attempt.id },
  });
}
