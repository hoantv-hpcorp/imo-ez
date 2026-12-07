import Link from "next/link";
import { LanguageSwitch } from "@/components/branding";
import { Icon } from "@/components/icons";
import { getLocale } from "@/lib/locale";
import { messages } from "@/lib/messages";
import { isUiPreviewEnabled } from "@/lib/ui-preview";
import { authConfig } from "@/lib/supabase";
import { authMessages } from "@/lib/auth-messages";

export default async function HomePage() {
  const preview = isUiPreviewEnabled();
  const auth = authConfig();
  const locale = preview || auth ? await getLocale() : "vi";
  const m = messages[locale];
  return (
    <main className="welcome-screen">
      <div className="welcome-card card">
        {(preview || auth) && <LanguageSwitch locale={locale} />}
        <div className="brand-mark"><Icon name="trophy" /></div>
        <h1 lang="vi">IMO thật dễ</h1>
        <p>{m.welcome}</p>
        {preview && <Link href="/family" className="button button-primary">{m.openFamily}<Icon name="right" /></Link>}
        {!preview && auth && <Link href="/login" className="button button-primary">{authMessages[locale].login}<Icon name="right" /></Link>}
      </div>
    </main>
  );
}
