import "server-only";

import type { EmailContent } from "./email-messages";

/**
 * Application email goes through Resend, whose `Idempotency-Key` header makes a repeated send
 * within 24 hours deliver once. Sign-in codes stay on Supabase Auth's SMTP.
 */
const sendTimeoutMs = 8_000;

export type EmailConfig = { apiKey: string; from: string; origin: string; baseUrl: string };

export function emailConfig(): EmailConfig | null {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  // Links come from configuration only: a request's Host header must never reach an email.
  const origin = process.env.APP_ORIGIN;
  if (!apiKey || !from || !origin) return null;
  return {
    apiKey, from, origin: new URL(origin).origin,
    baseUrl: (process.env.RESEND_BASE_URL || "https://api.resend.com").replace(/\/+$/, ""),
  };
}

export type SendResult =
  | { outcome: "SENT"; messageId: string | null; error: null }
  | { outcome: "RETRY" | "FAILED"; messageId: null; error: string };

export async function sendEmail(config: EmailConfig, to: string, content: EmailContent, key: string): Promise<SendResult> {
  let response: Response;
  try {
    response = await fetch(config.baseUrl + "/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify({ from: config.from, to: [to], ...content }),
      signal: AbortSignal.timeout(sendTimeoutMs),
    });
  } catch {
    return { outcome: "RETRY", messageId: null, error: "NETWORK" };
  }
  const body = await response.json().catch(() => null) as { id?: unknown; name?: unknown } | null;
  if (response.ok) {
    return { outcome: "SENT", messageId: typeof body?.id === "string" ? body.id : null, error: null };
  }
  const error = typeof body?.name === "string" && /^[a-z_]{1,64}$/.test(body.name) ? body.name : `HTTP_${response.status}`;
  // The key already delivered a message whose text has since changed, for example after a rename.
  if (error === "invalid_idempotent_request") return { outcome: "SENT", messageId: null, error: null };
  const temporary = response.status === 429 || response.status >= 500
    || error === "concurrent_idempotent_requests" || error === "resource_locked";
  return { outcome: temporary ? "RETRY" : "FAILED", messageId: null, error };
}
