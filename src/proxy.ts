import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "@/lib/supabase";

export async function proxy(request: NextRequest) {
  const config = authConfig();
  if (!config || !request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name))) {
    return NextResponse.next({ request });
  }
  let response = NextResponse.next({ request });
  const auth = createServerClient(config.url, config.key, {
    cookieOptions: config.cookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (updates) => {
        for (const { name, value } of updates) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        response.headers.set("Cache-Control", "private, no-store");
        for (const { name, value, options } of updates) response.cookies.set(name, value, options);
      },
    },
  });
  await auth.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/", "/login", "/family/:path*", "/settings", "/learn/:path*", "/parent/:path*", "/attempts/:path*", "/api/:path*"],
};
