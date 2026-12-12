import type { Metadata } from "next";
import Link from "next/link";
import { Brand, LanguageSwitch } from "@/components/branding";
import { getLocale } from "@/lib/locale";
import { privacyMessages } from "@/lib/privacy-messages";
import "./privacy.css";

export async function generateMetadata(): Promise<Metadata> {
  const text = privacyMessages[await getLocale()];
  return { title: `${text.title} · IMO thật dễ` };
}

/** The public privacy page. It needs no sign-in. */
export default async function PrivacyPage() {
  const locale = await getLocale();
  const text = privacyMessages[locale];
  return (
    <main className="privacy-page">
      <header className="privacy-head">
        <Brand />
        <LanguageSwitch locale={locale} />
      </header>
      <article className="card privacy-card">
        <h1>{text.title}</h1>
        <p className="privacy-updated">{text.updated}</p>
        <p>{text.intro}</p>
        {text.sections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
          </section>
        ))}
        <Link className="button button-line" href="/">{text.back}</Link>
      </article>
    </main>
  );
}
