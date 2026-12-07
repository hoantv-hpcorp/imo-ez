"use server";

import { cookies } from "next/headers";
import { localeCookie } from "@/lib/locale";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

export async function setLanguage(data: FormData) {
  if (!isUiPreviewEnabled()) return;
  const locale = data.get("locale");
  if (locale !== "vi" && locale !== "en") return;

  (await cookies()).set(localeCookie, locale, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    maxAge: 365 * 24 * 60 * 60,
  });
}
