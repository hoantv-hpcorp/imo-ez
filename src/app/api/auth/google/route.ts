import type { NextRequest } from "next/server";
import { ApiProblem, apiResponse, appOrigin, jsonInput } from "@/lib/app-api";
import { signInError } from "@/lib/sign-in";
import { authConfig, createAuthClient } from "@/lib/supabase";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    await jsonInput(request);
    const auth = await createAuthClient();
    const { data, error } = await auth.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: new URL("/auth/callback", appOrigin(request)).href, skipBrowserRedirect: true },
    });
    if (error) signInError(error);
    if (!data.url || new URL(data.url).origin !== new URL(authConfig()!.url).origin) {
      throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
    }
    return { url: data.url };
  });
}
