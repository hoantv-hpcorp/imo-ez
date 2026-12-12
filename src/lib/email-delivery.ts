import "server-only";

import { withWorkerTransaction } from "./database";
import { renderEmail, type EmailInput } from "./email-messages";
import { emailConfig, sendEmail, type EmailConfig } from "./email-provider";

const batchSize = 20;
// Stays under the provider's default of ten requests a second.
const sendSpacingMs = 120;

type Outcome = "SENT" | "RETRY" | "FAILED" | "CANCELLED";

/** Claim, recheck, send and record one email. The provider call runs outside any transaction. */
async function deliverNext(config: EmailConfig, invitationId: string | null): Promise<Outcome | null> {
  const [{ id }] = await withWorkerTransaction((tx) => tx.$queryRaw<{ id: string | null }[]>`
    select imo_private.claim_email_delivery(${invitationId}::uuid) as id
  `);
  if (!id) return null;

  // A separate transaction, so eligibility is read after the claim committed.
  const [{ input }] = await withWorkerTransaction((tx) => tx.$queryRaw<{ input: EmailInput | null }[]>`
    select imo_private.email_delivery_input(${id}::uuid) as input
  `);

  const result = input
    ? await sendEmail(config, input.to, renderEmail(input, config.origin), `imo-email/${id}`)
    : null;
  const outcome: Outcome = result?.outcome ?? "CANCELLED";
  await withWorkerTransaction(async (tx) => {
    await tx.$queryRaw`select imo_private.finish_email_delivery(${id}::uuid, ${outcome},
      ${result?.messageId ?? null}, ${result?.error ?? null})::text`;
  });
  return outcome;
}

/**
 * Send a just-queued invitation so the admin sees the result. A failure here leaves the delivery
 * queued for the scheduled job, so it never fails the request that created the invitation.
 */
export async function deliverInvitationNow(invitationId: string): Promise<void> {
  const config = emailConfig();
  if (!config) return;
  try {
    await deliverNext(config, invitationId);
  } catch (error) {
    console.error("Invitation email was not sent", error instanceof Error ? error.name : "");
  }
}

/** The scheduled run: queue the weekly summary when due, then send one bounded batch. */
export async function runEmailJob() {
  const [{ queued }] = await withWorkerTransaction((tx) => tx.$queryRaw<{ queued: number }[]>`
    select imo_private.enqueue_weekly_emails(clock_timestamp()) as queued
  `);
  const sent = { SENT: 0, RETRY: 0, FAILED: 0, CANCELLED: 0 };
  const config = emailConfig();
  if (!config) return { status: "NOT_CONFIGURED" as const, weeklyQueued: queued, sent, remaining: 0 };

  let processed = 0;
  while (processed < batchSize) {
    const outcome = await deliverNext(config, null);
    if (!outcome) break;
    sent[outcome] += 1;
    processed += 1;
    await new Promise((done) => setTimeout(done, sendSpacingMs));
  }
  return { status: "OK" as const, weeklyQueued: queued, sent, remaining: processed === batchSize ? 1 : 0 };
}
