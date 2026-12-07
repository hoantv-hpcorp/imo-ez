import { NextResponse, type NextRequest } from "next/server";
import { appOrigin } from "@/lib/app-api";
import { getFamilyContext } from "@/lib/family";
import { verifiedUser } from "@/lib/sign-in";
import { createAuthClient } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const origin = appOrigin(request);
  const redirect = (path: string) => NextResponse.redirect(new URL(path, origin), {
    headers: { "Cache-Control": "private, no-store" },
  });
  if (params.get("error") === "access_denied" || params.get("error_code") === "access_denied") {
    return redirect("/login?notice=google-cancelled");
  }
  const code = params.get("code");
  if (!code || code.length > 255) return redirect("/login?notice=temporary");
  try {
    const auth = await createAuthClient();
    const { data, error } = await auth.auth.exchangeCodeForSession(code);
    if (error) return redirect("/login?notice=temporary");
    const context = await getFamilyContext(verifiedUser(data.user), true);
    return redirect(context.screen === "FAMILY" ? "/family" : "/family/setup");
  } catch {
    return redirect("/login?notice=temporary");
  }
}
