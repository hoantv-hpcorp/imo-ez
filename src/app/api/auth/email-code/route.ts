import type { NextRequest } from "next/server";
import { apiResponse, jsonInput } from "@/lib/app-api";
import { emailInput, resendAt, signInError } from "@/lib/sign-in";
import { createAuthClient } from "@/lib/supabase";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const input = await jsonInput(request);
    const email = emailInput(input.email);
    const auth = await createAuthClient();
    const { error } = await auth.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error) signInError(error);
    return { email, resendAt: resendAt() };
  });
}
