import type { NextRequest } from "next/server";
import { ApiProblem, apiResponse, jsonInput } from "@/lib/app-api";
import { getFamilyContext } from "@/lib/family";
import { emailInput, signInError, verifiedUser } from "@/lib/sign-in";
import { createAuthClient } from "@/lib/supabase";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const input = await jsonInput(request);
    const email = emailInput(input.email);
    if (typeof input.code !== "string" || !/^\d{6}$/.test(input.code)) {
      throw new ApiProblem(422, "INVALID_CODE", { fields: { code: "INVALID_CODE" } });
    }
    const auth = await createAuthClient();
    const { data, error } = await auth.auth.verifyOtp({ email, token: input.code, type: "email" });
    if (error) signInError(error, true);
    return getFamilyContext(verifiedUser(data.user), true);
  });
}
