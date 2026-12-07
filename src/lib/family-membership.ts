import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { familyContext, fingerprint, requireMembership, type Membership } from "./family";
import { familyCommand, inputId, resourceId } from "./family-commands";
import type { VerifiedAccount } from "./supabase";

export type FamilyPerson = { membershipId: string; displayLabel: string; role: Membership["role"] };
type PersonRow = { membership_id: string; display_label: string; role: Membership["role"] };
type DepartureRow = { membership_id: string; successor_id: string | null; successor_label: string | null; closes_family: boolean };
export type DeparturePreview = ReturnType<typeof departureResult>;

function departureResult(row: DepartureRow) {
  return { membershipId: row.membership_id, expectedSuccessorId: row.successor_id,
    expectedSuccessorDisplayName: row.successor_label, closesFamily: row.closes_family };
}

async function departurePreview(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<DepartureRow[]>`
    select membership_id, successor_id, successor_label, closes_family from imo_private.family_departure_state()
  `;
  if (!row) throw new ApiProblem(403, "FAMILY_REQUIRED");
  return departureResult(row);
}

export function previewDeparture(account: VerifiedAccount) {
  return withAccountTransaction(account, departurePreview);
}

export function depart(account: VerifiedAccount, body: Record<string, unknown>, key: string) {
  const membershipId = inputId(body.membershipId, "membershipId");
  const successor = body.expectedSuccessorId === null ? null : inputId(body.expectedSuccessorId, "expectedSuccessorId");
  const expectedClosesFamily = body.expectedClosesFamily === undefined
    ? undefined
    : typeof body.expectedClosesFamily === "boolean"
      ? body.expectedClosesFamily
      : (() => { throw new ApiProblem(422, "INVALID_INPUT", { fields: { expectedClosesFamily: "INVALID_BOOLEAN" } }); })();
  const hash = fingerprint({ membershipId, expectedSuccessorId: successor, expectedClosesFamily });
  return withAccountTransaction(account, async (tx) => {
    if (expectedClosesFamily !== undefined) {
      await tx.$queryRaw`select imo_private.lock_current_account()::text`;
      const existing = await tx.familyActionReceipt.findUnique({
        where: { accountId_action_key: { accountId: account.id, action: "DEPART_FAMILY", key } },
      });
      if (!existing) {
        const [locked] = await tx.$queryRaw<{ id: string | null }[]>`select imo_private.lock_current_family() as id`;
        if (!locked.id) throw new ApiProblem(403, "FAMILY_REQUIRED");
        const preview = await departurePreview(tx);
        if (preview.membershipId === membershipId && preview.closesFamily !== expectedClosesFamily) {
          throw new ApiProblem(409, "SUCCESSOR_CHANGED", { current: preview });
        }
      }
    }
    const [result] = await tx.$queryRaw<{ outcome: string }[]>`
      select imo_private.depart_family(${membershipId}::uuid, ${successor}::uuid, ${key}, ${hash}) as outcome
    `;
    if (result.outcome === "FAMILY_REQUIRED") throw new ApiProblem(403, "FAMILY_REQUIRED");
    if (result.outcome === "SUCCESSOR_CHANGED") {
      throw new ApiProblem(409, "SUCCESSOR_CHANGED", { current: await departurePreview(tx) });
    }
    if (result.outcome !== "DEPARTED") throw new ApiProblem(409, result.outcome);
    return familyContext(tx, account.id);
  });
}

export function getFamilyPeople(account: VerifiedAccount) {
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const rows = await tx.$queryRaw<PersonRow[]>`
      select membership_id, display_label, role from imo_private.family_people() order by started_at, membership_id
    `;
    const people: FamilyPerson[] = rows.map((row) => ({ membershipId: row.membership_id, displayLabel: row.display_label, role: row.role }));
    return { member, people };
  });
}

export function offerTransfer(account: VerifiedAccount, targetMembershipId: unknown, key: string) {
  const id = inputId(targetMembershipId, "targetMembershipId");
  return familyCommand(account, { action: "OFFER_ADMIN_TRANSFER", admin: true, key, input: { id } }, async (tx) => {
    const [row] = await tx.$queryRaw<{ id: string | null }[]>`select imo_private.offer_admin_transfer(${id}::uuid) as id`;
    if (!row.id) throw new ApiProblem(404, "NOT_FOUND");
    return { transferId: row.id, status: "PENDING", targetMembershipId: id };
  });
}

export function acceptTransfer(account: VerifiedAccount, transferId: string, key: string) {
  const id = resourceId(transferId);
  return familyCommand(account, { action: "ACCEPT_ADMIN_TRANSFER", key, input: { id } }, async (tx) => {
    const [row] = await tx.$queryRaw<{ accepted: boolean }[]>`
      select imo_private.accept_admin_transfer(${id}::uuid) as accepted
    `;
    if (!row.accepted) throw new ApiProblem(409, "TRANSFER_UNAVAILABLE");
    return familyContext(tx, account.id);
  });
}
