import "server-only";

import type { AuthError, User } from "@supabase/supabase-js";
import { ApiProblem } from "./app-api";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function emailInput(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !emailPattern.test(email) || email.includes("\0")) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { email: "INVALID_EMAIL" } });
  }
  return email;
}

export function resendAt() {
  return new Date(Date.now() + 60_000).toISOString();
}

export function signInError(error: AuthError, verifying = false): never {
  if (error.status === 429) throw new ApiProblem(429, "AUTH_THROTTLED", { retryAt: resendAt() });
  if (verifying && (error.code === "otp_expired" || error.status === 400 || error.status === 403)) {
    throw new ApiProblem(422, "INVALID_CODE", { fields: { code: "INVALID_CODE" } });
  }
  throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
}

export function verifiedUser(user: User | null) {
  if (!user?.email || !user.email_confirmed_at) throw new ApiProblem(401, "AUTH_REQUIRED");
  return { id: user.id, email: user.email.trim().toLowerCase() };
}
