import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import type { Locale } from "./messages";

export const localeCookie = "imo_locale";

export const getLocale = cache(async (): Promise<Locale> => {
  return (await cookies()).get(localeCookie)?.value === "en" ? "en" : "vi";
});
