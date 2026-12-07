import { setLanguage } from "@/app/language";
import { messages, type Locale } from "@/lib/messages";
import { Icon } from "./icons";

export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="brand">
      <span className="brand-mark"><Icon name="trophy" /></span>
      <span><strong lang="vi">IMO thật dễ</strong>{subtitle && <small>{subtitle}</small>}</span>
    </div>
  );
}

export function LanguageSwitch({ locale }: { locale: Locale }) {
  const m = messages[locale];
  return (
    <form action={setLanguage} className="language-switch" aria-label={m.chooseLanguage}>
      <button type="submit" name="locale" value="vi" aria-label={m.vietnamese} aria-pressed={locale === "vi"}>VI</button>
      <button type="submit" name="locale" value="en" aria-label={m.english} aria-pressed={locale === "en"}>EN</button>
    </form>
  );
}
