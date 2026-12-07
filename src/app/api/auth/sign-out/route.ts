import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { signInError } from "@/lib/sign-in";
import { createAuthClient } from "@/lib/supabase";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    await jsonInput(request);
    await requireAccount();
    const auth = await createAuthClient();
    const { error } = await auth.auth.signOut({ scope: "local" });
    if (error) signInError(error);
    return { signedOut: true };
  });
}
