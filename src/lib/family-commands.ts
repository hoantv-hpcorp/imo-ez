import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { checkReceipt, fingerprint, requireMembership, uidPattern, type Membership } from "./family";
import type { VerifiedAccount } from "./supabase";

export function resourceId(value: unknown) {
  if (typeof value !== "string" || !uidPattern.test(value)) throw new ApiProblem(404, "NOT_FOUND");
  return value.toLowerCase();
}

export function inputId(value: unknown, field: string) {
  if (typeof value !== "string" || !uidPattern.test(value)) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { [field]: "INVALID_ID" } });
  }
  return value.toLowerCase();
}

export async function auditFamilyEvent(tx: Prisma.TransactionClient, actorId: string, targetId: string, action: string) {
  await tx.$executeRaw`insert into imo_private.family_audit_events (actor_id, target_id, action)
    values (${actorId}::uuid, ${targetId}::uuid, ${action})`;
}

export function familyCommand<Result extends Prisma.InputJsonObject>(
  account: VerifiedAccount,
  command: { action: string; key: string; input: unknown; admin?: boolean },
  run: (tx: Prisma.TransactionClient, member: Membership) => Promise<Result>,
) {
  const hash = fingerprint(command.input);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id, true);
    if (command.admin && member.role !== "ADMIN") throw new ApiProblem(403, "ADMIN_REQUIRED");
    const key = { accountId: account.id, action: command.action, key: command.key };
    const receipt = await tx.familyActionReceipt.findUnique({ where: { accountId_action_key: key } });
    if (receipt) {
      checkReceipt(receipt, member.familyId, hash);
      return receipt.result as Result;
    }
    const result = await run(tx, member);
    await tx.familyActionReceipt.create({ data: { ...key, familyId: member.familyId, fingerprint: hash, result } });
    return result;
  });
}
