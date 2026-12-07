import { LoginForm } from "@/components/login-form";
import { getLocale } from "@/lib/locale";
import { isUiPreviewEnabled } from "@/lib/ui-preview";
import "./login.css";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const [locale, { notice }] = await Promise.all([getLocale(), searchParams]);
  const status = notice === "google-cancelled" || notice === "temporary" ? notice : undefined;
  return <LoginForm locale={locale} notice={status} showLanguageSwitch={isUiPreviewEnabled()} />;
}
