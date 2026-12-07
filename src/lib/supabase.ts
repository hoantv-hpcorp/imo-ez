import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";

export function authConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return {
    url, key,
    cookieOptions: {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.VERCEL === "1" || process.env.APP_ORIGIN?.startsWith("https://"),
    },
  };
}

export async function createAuthClient(readOnly = false) {
  const config = authConfig();
  if (!config) throw new Error("Supabase Auth is unavailable");
  const jar = await cookies();
  return createServerClient(config.url, config.key, {
    cookieOptions: config.cookieOptions,
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (updates) => {
        if (readOnly) return;
        for (const { name, value, options } of updates) jar.set(name, value, options);
      },
    },
  });
}

export type VerifiedAccount = { id: string; email: string };

export const getVerifiedAccount = cache(async (): Promise<VerifiedAccount | null> => {
  if (!authConfig()) return null;
  const client = await createAuthClient(true);
  const { data: { user }, error } = await client.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError" && (!error.status || error.status >= 500)) {
    throw new Error("Supabase Auth verification unavailable");
  }
  if (error || !user?.email || !user.email_confirmed_at) return null;
  return { id: user.id, email: user.email.trim().toLowerCase() };
});
