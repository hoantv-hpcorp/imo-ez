import "server-only";

import MailComposer from "nodemailer/lib/mail-composer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import type { EmailContent } from "./email-messages";

/**
 * Application email goes through Gmail SMTP with the same account that Supabase Auth uses for
 * sign-in codes. SMTP has no idempotency key, so a message is sent again only when the server
 * certainly did not accept it.
 */
const senderName = "IMO thật dễ";
const connectTimeoutMs = 8_000;
const socketTimeoutMs = 10_000;

export type EmailConfig = { user: string; password: string; host: string; port: number; origin: string };

export function emailConfig(): EmailConfig | null {
  const user = process.env.SMTP_USER;
  // Google displays app passwords in groups separated by spaces.
  const password = process.env.SMTP_PASSWORD?.replace(/\s+/g, "");
  // Links come from configuration only: a request's Host header must never reach an email.
  const origin = process.env.APP_ORIGIN;
  if (!user || !password || !origin) return null;
  return {
    user, password, origin: new URL(origin).origin,
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: Number(process.env.SMTP_PORT) || 465,
  };
}

export type SendResult =
  | { outcome: "SENT"; messageId: string; error: null }
  | { outcome: "RETRY" | "FAILED"; messageId: null; error: string };

export async function sendEmail(config: EmailConfig, to: string, content: EmailContent, deliveryId: string): Promise<SendResult> {
  const messageId = `<imo-email.${deliveryId}@${config.user.split("@")[1] ?? "localhost"}>`;
  const message = new MailComposer({
    from: { name: senderName, address: config.user },
    // An address object, so that the value is never read as a list of recipients.
    to: { name: "", address: to },
    messageId,
    ...content,
  }).compile();
  const secure = config.port === 465;
  const local = config.host === "127.0.0.1" || config.host === "localhost";
  const connection = new SMTPConnection({
    host: config.host,
    port: config.port,
    secure,
    requireTLS: !secure && !local,
    connectionTimeout: connectTimeoutMs,
    greetingTimeout: connectTimeoutMs,
    socketTimeout: socketTimeoutMs,
  });
  // The library reports some failures as events and others to the step's callback.
  const dropped = new Promise<never>((_, reject) => {
    connection.on("error", reject);
    connection.once("end", () => reject(new Error("closed")));
  });
  dropped.catch(() => {});
  const step = (run: (done: (error?: Error | null) => void) => void) => Promise.race([
    new Promise<void>((resolve, reject) => run((error) => (error ? reject(error) : resolve()))),
    dropped,
  ]);

  let handedOver = false;
  try {
    await step((done) => connection.connect(done));
    await step((done) => connection.login({ user: config.user, pass: config.password }, done));
    handedOver = true;
    await step((done) => connection.send(message.getEnvelope(), message.createReadStream(), done));
    connection.quit();
    return { outcome: "SENT", messageId, error: null };
  } catch (failure) {
    connection.close();
    const reply = (failure as { responseCode?: number }).responseCode;
    // A reply from the server means it refused the message: 4xx is temporary.
    if (reply) return { outcome: reply < 500 ? "RETRY" : "FAILED", messageId: null, error: `SMTP_${reply}` };
    // Without a reply after hand-over, the message may have been accepted.
    if (handedOver) return { outcome: "FAILED", messageId: null, error: "UNCONFIRMED" };
    return { outcome: "RETRY", messageId: null, error: "NETWORK" };
  }
}
