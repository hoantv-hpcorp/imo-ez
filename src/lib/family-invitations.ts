import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { deliverInvitationNow } from "./email-delivery";
import { checkReceipt, familyContext, fingerprint, requireMembership } from "./family";
import { auditFamilyEvent, familyCommand, resourceId } from "./family-commands";
import type { Locale } from "./messages";
import { emailInput } from "./sign-in";
import type { VerifiedAccount } from "./supabase";

const cooldownMs = 60_000;
const expiryMs = 7 * 24 * 60 * 60 * 1000;
const pending = { acceptedAt: null, revokedAt: null, supersededAt: null } as const;
const fields = { id: true, emailKey: true, expiresAt: true, resendAt: true, deliveryState: true } as const;
type InvitationRow = Prisma.InvitationGetPayload<{ select: typeof fields }>;
export type InvitationStatus = ReturnType<typeof invitationStatus>;

function invitationStatus(row: InvitationRow) {
  return { invitationId: row.id, email: row.emailKey, expiresAt: row.expiresAt.toISOString(),
    resendAt: row.resendAt.toISOString(), deliveryState: row.deliveryState };
}

async function databaseNow(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ instant: Date }[]>`select clock_timestamp() as instant`;
  return row.instant;
}

export function listInvitations(account: VerifiedAccount) {
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    if (member.role !== "ADMIN") throw new ApiProblem(403, "ADMIN_REQUIRED");
    const now = await databaseNow(tx);
    const rows = await tx.invitation.findMany({
      where: { familyId: member.familyId, ...pending, expiresAt: { gt: now } },
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }], select: fields,
    });
    return rows.map(invitationStatus);
  });
}

/** Send the queued email after the command has committed, then report the resulting state. */
async function sendAndRefresh(account: VerifiedAccount, status: InvitationStatus) {
  await deliverInvitationNow(status.invitationId);
  return withAccountTransaction(account, async (tx) => {
    const row = await tx.invitation.findUnique({ where: { id: status.invitationId }, select: fields });
    return row ? invitationStatus(row) : status;
  });
}

export async function createInvitation(account: VerifiedAccount, input: unknown, key: string, locale: Locale) {
  const email = emailInput(input);
  const action = "CREATE_INVITATION";
  const status = await familyCommand(account, { action, admin: true, key, input: { email } }, async (tx, member) => {
    const now = await databaseNow(tx);
    const match = await tx.invitation.findFirst({
      where: { familyId: member.familyId, emailKey: email, ...pending }, select: fields,
    });
    if (match && match.expiresAt > now) return invitationStatus(match);
    if (match) await tx.invitation.update({ where: { id: match.id }, data: { supersededAt: now }, select: { id: true } });
    const row = await tx.invitation.create({
      data: { familyId: member.familyId, familyLabel: account.email, emailKey: email, locale,
        expiresAt: new Date(now.getTime() + expiryMs), resendAt: new Date(now.getTime() + cooldownMs) },
      select: fields,
    });
    await auditFamilyEvent(tx, account.id, row.id, action);
    return invitationStatus(row);
  });
  return sendAndRefresh(account, status);
}

async function activeInvitation(tx: Prisma.TransactionClient, familyId: string, id: string, now: Date) {
  const row = await tx.invitation.findFirst({
    where: { id, familyId }, select: { ...fields, acceptedAt: true, revokedAt: true, supersededAt: true },
  });
  if (!row) throw new ApiProblem(404, "NOT_FOUND");
  if (row.acceptedAt || row.revokedAt || row.supersededAt || row.expiresAt <= now) {
    throw new ApiProblem(409, "INVITATION_UNAVAILABLE");
  }
  return row;
}

export async function resendInvitation(account: VerifiedAccount, invitationId: string, key: string, locale: Locale) {
  const id = resourceId(invitationId);
  const action = "RESEND_INVITATION";
  const status = await familyCommand(account, { action, admin: true, key, input: { id } }, async (tx, member) => {
    const now = await databaseNow(tx);
    const invitation = await activeInvitation(tx, member.familyId, id, now);
    if (invitation.resendAt > now) {
      throw new ApiProblem(429, "INVITATION_RESEND_THROTTLED", { retryAt: invitation.resendAt.toISOString() });
    }
    // The expiry advances only after the provider accepts the new email.
    const row = await tx.invitation.update({
      where: { id }, select: fields,
      data: { deliveryState: "QUEUED", deliveryRevision: { increment: 1 }, locale, resendAt: new Date(now.getTime() + cooldownMs) },
    });
    await auditFamilyEvent(tx, account.id, row.id, action);
    return invitationStatus(row);
  });
  return sendAndRefresh(account, status);
}

export function revokeInvitation(account: VerifiedAccount, invitationId: string, key: string) {
  const id = resourceId(invitationId);
  const action = "REVOKE_INVITATION";
  return familyCommand(account, { action, admin: true, key, input: { id } }, async (tx, member) => {
    const now = await databaseNow(tx);
    await activeInvitation(tx, member.familyId, id, now);
    await tx.invitation.update({ where: { id }, data: { revokedAt: now }, select: { id: true } });
    await auditFamilyEvent(tx, account.id, id, action);
    return { invitationId: id, revokedAt: now.toISOString() };
  });
}

export function acceptInvitation(account: VerifiedAccount, invitationId: string, key: string) {
  const id = resourceId(invitationId);
  const action = "ACCEPT_INVITATION";
  const hash = fingerprint({ id });
  return withAccountTransaction(account, async (tx) => {
    await tx.$queryRaw`select imo_private.lock_current_account()::text`;
    const before = await familyContext(tx, account.id);
    const receipt = await tx.familyActionReceipt.findUnique({
      where: { accountId_action_key: { accountId: account.id, action, key } },
    });
    if (receipt) {
      checkReceipt(receipt, before.membership?.familyId, hash);
      return before;
    }
    if (before.membership) throw new ApiProblem(409, "FAMILY_ALREADY_JOINED", { current: before });
    const [joined] = await tx.$queryRaw<{ family_id: string | null }[]>`
      select imo_private.join_family_invitation(${id}::uuid) as family_id
    `;
    const current = await familyContext(tx, account.id);
    if (!joined.family_id) throw new ApiProblem(409, "INVITATION_UNAVAILABLE", { current });
    await tx.familyActionReceipt.create({
      data: { accountId: account.id, familyId: joined.family_id, action, key, fingerprint: hash, result: current },
    });
    return current;
  });
}
