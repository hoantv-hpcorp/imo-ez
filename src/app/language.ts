"use server";

import { cookies } from "next/headers";
import { localeCookie } from "@/lib/locale";
import { isLocale } from "@/lib/messages";

export async function setLanguage(data: FormData) {
  const locale = data.get("locale");
  if (!isLocale(locale)) return;

  (await cookies()).set(localeCookie, locale, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 365 * 24 * 60 * 60,
  });
}
