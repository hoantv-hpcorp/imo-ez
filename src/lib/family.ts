import "server-only";

import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import type { VerifiedAccount } from "./supabase";
import { learnerInput, type LearnerInput, type LearnerSummary } from "./learner-input";

export type Membership = { membershipId: string; familyId: string; role: "ADMIN" | "MEMBER" };
type Invitation = { id: string; familyLabel: string; expiresAt: string };
export type AdminTransfer = { id: string; fromMembershipId: string; toMembershipId: string };
type FamilyScreen = "FAMILY" | "INVITED_WITH_FAMILY" | "CHOOSE_FAMILY" | "SETUP_FAMILY";
export type FamilyContext = {
  screen: FamilyScreen;
  membership: Membership | null;
  pendingInvitations: Invitation[];
  pendingAdminTransfer: AdminTransfer | null;
  notifications: { id: string; kind: string; createdAt: string }[];
};

const learnerFields = { id: true, nickname: true, grade: true, avatarId: true } as const;
export const uidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function activeMembership(tx: Prisma.TransactionClient, accountId: string): Promise<Membership | null> {
  const row = await tx.membership.findFirst({
    where: { accountId, endedAt: null, family: { closedAt: null } },
    select: { id: true, familyId: true, role: true },
  });
  return row ? { membershipId: row.id, familyId: row.familyId, role: row.role } : null;
}

export async function familyContext(tx: Prisma.TransactionClient, accountId: string): Promise<FamilyContext> {
  const membership = await activeMembership(tx, accountId);
  const pending = await tx.$queryRaw<{ id: string; family_label: string; expires_at: Date }[]>`
    select id, family_label, expires_at from imo_private.pending_family_invitations()
  `;
  let pendingAdminTransfer: AdminTransfer | null = null;
  let notifications: FamilyContext["notifications"] = [];
  if (membership) {
    const [transfer] = await tx.$queryRaw<{ id: string; from_membership_id: string; to_membership_id: string }[]>`
      select id, from_membership_id, to_membership_id from imo_private.pending_admin_transfer()
    `;
    if (transfer) pendingAdminTransfer = { id: transfer.id, fromMembershipId: transfer.from_membership_id,
      toMembershipId: transfer.to_membership_id };
    notifications = (await tx.familyNotice.findMany({
      where: { accountId, familyId: membership.familyId }, orderBy: { createdAt: "desc" }, take: 5,
      select: { id: true, kind: true, createdAt: true },
    })).map((notice) => ({ ...notice, createdAt: notice.createdAt.toISOString() }));
  }
  const screen = membership
    ? pending.length ? "INVITED_WITH_FAMILY" : "FAMILY"
    : pending.length ? "CHOOSE_FAMILY" : "SETUP_FAMILY";
  return { screen, membership, pendingInvitations: pending.map(({ id, family_label, expires_at }) => (
    { id, familyLabel: family_label, expiresAt: expires_at.toISOString() }
  )), pendingAdminTransfer, notifications };
}

export function getFamilyContext(account: VerifiedAccount, signIn = false) {
  return withAccountTransaction(account, async (tx) => {
    if (signIn) await tx.$queryRaw`select imo_private.establish_family(false)`;
    return familyContext(tx, account.id);
  });
}

type Receipt = { familyId: string; fingerprint: string; result: Prisma.JsonValue };
export function fingerprint(body: unknown) {
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

export function checkReceipt(receipt: Receipt, familyId: string | undefined, expected: string) {
  if (receipt.familyId !== familyId || receipt.fingerprint !== expected) {
    throw new ApiProblem(409, "IDEMPOTENCY_CONFLICT");
  }
}

export function createFamily(account: VerifiedAccount, key: string) {
  return withAccountTransaction(account, async (tx) => {
    const action = "CREATE_FAMILY";
    const requestHash = fingerprint({});
    await tx.$queryRaw`select imo_private.lock_current_account()::text`;
    const initial = await familyContext(tx, account.id);
    const existing = await tx.familyActionReceipt.findUnique({ where: { accountId_action_key: { accountId: account.id, action, key } } });
    if (existing) {
      checkReceipt(existing, initial.membership?.familyId, requestHash);
      return initial;
    }
    if (initial.membership) throw new ApiProblem(409, "FAMILY_ALREADY_JOINED", { current: initial });
    const [created] = await tx.$queryRaw<{ id: string | null }[]>`select imo_private.establish_family(true) as id`;
    const current = await familyContext(tx, account.id);
    if (!created.id) throw new ApiProblem(409, "FAMILY_ALREADY_JOINED", { current });
    await tx.familyActionReceipt.create({ data: {
      accountId: account.id, familyId: created.id, action, key, fingerprint: requestHash, result: current,
    } });
    return current;
  });
}

export async function requireMembership(tx: Prisma.TransactionClient, accountId: string, lock = false) {
  if (lock) {
    const [locked] = await tx.$queryRaw<{ id: string | null }[]>`select imo_private.lock_current_family() as id`;
    if (!locked.id) throw new ApiProblem(403, "FAMILY_REQUIRED");
  }
  const membership = await activeMembership(tx, accountId);
  if (membership) return membership;
  throw new ApiProblem(403, "FAMILY_REQUIRED");
}

export function listLearners(account: VerifiedAccount) {
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    return tx.learner.findMany({ where: { familyId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: learnerFields });
  });
}

export function listLearnerJoinDates(account: VerifiedAccount) {
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    const rows = await tx.learner.findMany({ where: { familyId }, select: { id: true, createdAt: true } });
    return Object.fromEntries(rows.map((row) => [row.id, row.createdAt.toISOString()]));
  });
}

function duplicateNickname(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { nickname: "NICKNAME_DUPLICATE" } });
  }
  throw error;
}

export function addLearner(account: VerifiedAccount, input: Record<string, unknown>, key: string) {
  const profile = learnerInput(input, false) as Required<LearnerInput>;
  const requestHash = fingerprint(profile);
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id, true);
    const action = "ADD_LEARNER";
    const existing = await tx.familyActionReceipt.findUnique({ where: { accountId_action_key: { accountId: account.id, action, key } } });
    if (existing) {
      checkReceipt(existing, familyId, requestHash);
      return existing.result as LearnerSummary;
    }
    const result = await tx.learner.create({ data: { familyId, ...profile }, select: learnerFields }).catch(duplicateNickname);
    await tx.familyActionReceipt.create({ data: {
      accountId: account.id, familyId, action, key, fingerprint: requestHash, result,
    } });
    return result;
  });
}

export function editLearner(account: VerifiedAccount, learnerId: string, input: Record<string, unknown>) {
  if (!uidPattern.test(learnerId)) throw new ApiProblem(404, "NOT_FOUND");
  const profile = learnerInput(input, true);
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id, true);
    const existing = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true } });
    if (!existing) throw new ApiProblem(404, "NOT_FOUND");
    return tx.learner.update({ where: { id: existing.id }, data: profile, select: learnerFields }).catch(duplicateNickname);
  });
}
