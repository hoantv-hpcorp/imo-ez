import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/lexend";
import "@fontsource-variable/baloo-2";
import { getLocale } from "@/lib/locale";
import { isUiPreviewEnabled } from "@/lib/ui-preview";
import "./globals.css";

export const metadata: Metadata = {
  title: "IMO thật dễ",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = isUiPreviewEnabled() ? await getLocale() : "vi";
  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  );
}
