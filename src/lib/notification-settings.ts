import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import type { Locale } from "./messages";
import type { DeliveryStatus, NotificationSettingsView } from "./settings-types";
import type { VerifiedAccount } from "./supabase";

const preferences = ["weeklyEmail", "submissionEmail"] as const;

async function latestDelivery(tx: Prisma.TransactionClient, accountId: string, familyId: string,
  kind: "WEEKLY" | "SUBMISSION"): Promise<DeliveryStatus | null> {
  const row = await tx.emailDelivery.findFirst({
    where: { accountId, familyId, kind, status: { not: "CANCELLED" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { status: true, createdAt: true, finishedAt: true },
  });
  if (!row || row.status === "CANCELLED") return null;
  return {
    state: row.status === "SENDING" ? "QUEUED" : row.status,
    at: (row.finishedAt ?? row.createdAt).toISOString(),
  };
}

async function view(tx: Prisma.TransactionClient, accountId: string, familyId: string): Promise<NotificationSettingsView> {
  const saved = await tx.notificationPreference.findUnique({ where: { accountId } });
  return {
    weeklyEmail: saved?.weeklySince != null,
    submissionEmail: saved?.submissionSince != null,
    deliveries: {
      weekly: await latestDelivery(tx, accountId, familyId, "WEEKLY"),
      submission: await latestDelivery(tx, accountId, familyId, "SUBMISSION"),
    },
  };
}

export function getNotificationSettings(account: VerifiedAccount) {
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    return view(tx, account.id, familyId);
  });
}

/** Both family roles choose their own account's emails. The email language follows the UI. */
export function updateNotificationSettings(account: VerifiedAccount, body: Record<string, unknown>, locale: Locale) {
  const fields: Record<string, string> = {};
  for (const name of preferences) {
    if (body[name] !== undefined && typeof body[name] !== "boolean") fields[name] = "INVALID_BOOLEAN";
  }
  if (preferences.every((name) => body[name] === undefined)) fields.weeklyEmail = "REQUIRED";
  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  const { weeklyEmail, submissionEmail } = body as { weeklyEmail?: boolean; submissionEmail?: boolean };

  return withAccountTransaction(account, async (tx) => {
    // Locks the account row and stores the verified address that the emails are sent to.
    await tx.$queryRaw`select imo_private.lock_current_account()::text`;
    const { familyId } = await requireMembership(tx, account.id);
    const saved = await tx.notificationPreference.findUnique({ where: { accountId: account.id } });
    const now = await databaseNow(tx);
    // Keeping an opt-in keeps its start, which decides who was opted in at a weekly cutoff.
    const since = (enabled: boolean | undefined, current: Date | null) =>
      enabled === undefined ? current : enabled ? current ?? now : null;
    const data = {
      weeklySince: since(weeklyEmail, saved?.weeklySince ?? null),
      submissionSince: since(submissionEmail, saved?.submissionSince ?? null),
      locale,
      updatedAt: now,
    };
    await tx.notificationPreference.upsert({
      where: { accountId: account.id },
      create: { accountId: account.id, ...data },
      update: data,
    });
    return view(tx, account.id, familyId);
  });
}
