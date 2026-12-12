"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { authMessages } from "@/lib/auth-messages";
import type { Locale } from "@/lib/messages";
import { paperMessages } from "@/lib/paper-messages";
import { formatPaperTitle, type LearnerCatalog, type ParentNoteSummary } from "@/lib/paper-types";
import { retryMessages } from "@/lib/retry-messages";
import { Brand, LanguageSwitch } from "./branding";
import { Icon, type IconName } from "./icons";
import { PaperCatalog } from "./paper-catalog";
import { RetryPractice } from "./retry-practice";
import { usePreview, type Learner } from "./preview-context";
import { RecoveryNotice } from "./ui-states";
import { SignOutButton, useSignOut } from "./family-setup";
import { SettingsData } from "./settings-data";
import { SettingsLearners } from "./settings-learners";
import { SettingsLearning } from "./settings-learning";
import { ParentHistory } from "./parent-history";
import { ParentOverview } from "./parent-overview";
import type { HistoryStatusFilter, LearnerDashboard, LearnerHistory } from "@/lib/insight-types";
import { insightMessages } from "@/lib/insight-messages";

const graphemes = new Intl.Segmenter("vi", { granularity: "grapheme" });

function initialFor(label: string, locale: Locale) {
  const first = [...graphemes.segment(label.trim())][0]?.segment ?? "P";
  return first.toLocaleUpperCase(locale);
}

const childSections = {
  home: ["home", "home", ""],
  papers: ["papers", "book", "/papers"],
  retry: ["reviewTogether", "retry", "/retry"],
  vocabulary: ["vocabulary", "words", "/vocabulary"],
  garden: ["garden", "star", "/garden"],
} as const;

export type ChildSection = keyof typeof childSections;
export type ParentSection = "overview" | "history" | "settings";

export function SectionUnavailable({ attempt = false }: { attempt?: boolean }) {
  const { locale, m, live } = usePreview();
  const title = attempt
    ? (live ? paperMessages[locale].attemptNotFound : m.attemptUnavailable)
    : m.learnerUnavailable;
  return <main className="status-page"><RecoveryNotice title={title}
    link={{ label: m.backToFamily, href: "/family" }} /></main>;
}

type NavigationItem = { key: string; label: string; href: string; icon: IconName; badge?: number };

function ParentAccountCard({ settingsHref }: { settingsHref: string }) {
  const { locale, m, live, account } = usePreview();
  const auth = authMessages[locale];
  const { busy, error, signOut } = useSignOut(live);
  const label = account ? (account.displayName || account.email) : m.sampleParent;
  const avatarTone = account?.role === "MEMBER" ? "sky" : "leaf";
  const initial = initialFor(label, locale);

  return (
    <>
      <div className="profile-split">
        <Link className="profile-split-main" href={settingsHref}>
          <span className={`parent-avatar parent-avatar-${avatarTone}`} aria-hidden="true">{initial}</span>
          <span className="profile-split-copy">
            <strong title={label}>{label}</strong>
            <small>{m.accountSettings}</small>
          </span>
        </Link>
        <button
          type="button"
          className="profile-logout"
          aria-label={auth.signOut}
          title={auth.signOut}
          disabled={busy}
          onClick={signOut}
        >
          <Icon name="logout" />
        </button>
      </div>
      {error && <p className="field-error profile-logout-error" role="alert">{auth.signOutError}</p>}
    </>
  );
}

function AccountDataCard() {
  const { locale, m, live } = usePreview();
  const auth = authMessages[locale];
  const { busy, error, signOut } = useSignOut(live);

  return (
    <section className="card account-settings-card" aria-labelledby="account-settings-title">
      <h2 id="account-settings-title">{m.accountAndData}</h2>
      <div className="account-signout-row">
        <div className="account-signout-copy">
          <strong>{auth.signOut}</strong>
          <span>{m.signOutDevice}</span>
        </div>
        <button type="button" className="button button-line button-sm" disabled={busy} onClick={signOut}>
          <Icon name="logout" />{auth.signOut}
        </button>
      </div>
      {error && <p className="field-error" role="alert">{auth.signOutError}</p>}
    </section>
  );
}

export function WorkspaceShell({ mode, learner, active, children, retryDueCount = 0, pendingReviewCount = 0 }: {
  mode: "child" | "parent";
  learner: Learner;
  active: ChildSection | ParentSection;
  children: ReactNode;
  retryDueCount?: number;
  pendingReviewCount?: number;
}) {
  const { locale, m } = usePreview();
  const child = mode === "child";
  const baseChild = `/learn/${learner.id}`;
  const baseParent = `/parent/${learner.id}`;
  const settingsHref = `/settings?learner=${learner.id}`;
  const items: NavigationItem[] = child
    ? Object.entries(childSections).map(([key, [label, icon, path]]) => ({ key, label: m[label], icon, href: `${baseChild}${path}`,
      badge: key === "retry" && retryDueCount > 0 ? retryDueCount : undefined }))
    : [
      { key: "overview", label: m.overview, icon: "chart", href: `${baseParent}/overview` },
      { key: "history", label: m.history, icon: "clock", href: `${baseParent}/history`,
        badge: pendingReviewCount > 0 ? pendingReviewCount : undefined },
      { key: "settings", label: m.settings, icon: "settings", href: settingsHref },
    ];
  const subtitle = child ? m.childArea : m.parentArea;

  return (
    <div className="workspace-shell" data-mode={mode}>
      <a href="#workspace-main" className="skip-link">{m.skip}</a>
      <aside className="workspace-sidebar">
        <Link className="workspace-brand" href="/family"><Brand subtitle={subtitle} /></Link>
        <nav className="workspace-nav" aria-label={subtitle}>
          {items.map((item) => <Link key={item.key} className="workspace-nav-link" href={item.href}
            aria-current={active === item.key ? "page" : undefined}><Icon name={item.icon} /><span>{item.label}</span>
            {item.badge !== undefined && <span className="nav-badge" aria-label={child ? retryMessages[locale].dueBadge(item.badge) : insightMessages[locale].pendingBadge(item.badge)}
              title={child ? undefined : insightMessages[locale].pendingBadge(item.badge)}>{item.badge}</span>}</Link>)}
        </nav>
        <div className="workspace-profile">
          <Link className="button button-line switch-mode" href={child ? `${baseParent}/overview` : baseChild}>
            <Icon name={child ? "users" : "swap"} />{child ? m.parentMode : m.childMode}
          </Link>
          {child ? (
            <Link className="profile-link" href="/family">
              <span className={`profile-avatar tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
              <span><strong>{learner.name}</strong><small>{m.grade} {learner.grade} · {m.switchLearner}</small></span>
            </Link>
          ) : (
            <ParentAccountCard settingsHref={settingsHref} />
          )}
        </div>
      </aside>
      <main id="workspace-main" className="workspace-main" tabIndex={-1}>
        <div className="workspace-content">
          <header className="workspace-top">
            <Link className="compact-brand" href="/family"><Brand /></Link>
            <LanguageSwitch locale={locale} />
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}

export function ChildPage({
  learnerId,
  section,
  initialCatalog,
  latestNote = null,
  retryDueCount = 0,
}: {
  learnerId: string;
  section: ChildSection;
  initialCatalog?: LearnerCatalog;
  latestNote?: ParentNoteSummary | null;
  retryDueCount?: number;
}) {
  const { locale, m, learners, live } = usePreview();
  const pm = paperMessages[locale];
  const learner = learners.find((profile) => profile.id === learnerId);
  if (!learner) return <SectionUnavailable />;
  const paperSection = section === "home" || section === "papers";
  const showPaper = paperSection && learner.id === "na";
  const openPapers = initialCatalog?.groups
    .flatMap((group) => group.papers)
    .flatMap((card) => card.openAttempt ? [{ card, open: card.openAttempt }] : []) ?? [];

  return (
    <WorkspaceShell mode="child" learner={learner} active={section} retryDueCount={retryDueCount}>
      {!(live && section === "retry") && <div className="workspace-heading">
        <span className="pill tint-leaf">{m.grade} {learner.grade}</span>
        <h1>{section === "home" ? `${m.greeting}, ${learner.name}!` : m[childSections[section][0]]}</h1>
      </div>}
      {live ? (
        section === "papers" ? (
          <PaperCatalog
            key={learner.id}
            learnerId={learner.id}
            learnerGrade={learner.grade}
            initialCatalog={initialCatalog}
          />
        ) : section === "retry" ? (
          <RetryPractice key={learner.id} learnerId={learner.id} locale={locale} title={m.reviewTogether} />
        ) : section === "home" ? (
          <>
          {openPapers.length > 0 ? (
            <section aria-labelledby="home-resume-title">
              <div className="home-resume-head">
                <h2 id="home-resume-title">{pm.homeResumeTitle}</h2>
                <Link className="button button-line button-sm" href={`/learn/${learner.id}/papers`}>
                  {pm.openPapersAction}
                </Link>
              </div>
              <ul className="home-resume-list">
                {openPapers.map(({ card, open }) => (
                  <li key={open.attemptId} className="paper-preview card">
                    <span className="paper-icon tint-sky"><Icon name="book" /></span>
                    <div className="home-paper-copy">
                      <span className="pill tint-sky">
                        {pm.inProgressStatus(open.answeredCount, card.questionCount)}
                      </span>
                      <h3 id={`resume-paper-${open.attemptId}`}>{formatPaperTitle(card, locale)}</h3>
                    </div>
                    <div className="paper-actions">
                      <Link className="button button-primary" href={`/attempts/${open.attemptId}`}
                        aria-describedby={`resume-paper-${open.attemptId}`}>
                        {pm.resumeAction}<Icon name="right" />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section className="paper-preview card" aria-labelledby="home-papers-title">
              <span className="paper-icon tint-leaf"><Icon name="book" /></span>
              <div className="home-paper-copy">
                <h2 id="home-papers-title">{pm.homePapersTitle}</h2>
                <p className="muted-copy">{pm.homePapersBody(initialCatalog?.totalPapers ?? 0, learner.grade)}</p>
              </div>
              <div className="paper-actions">
                <Link className="button button-primary" href={`/learn/${learner.id}/papers`}>
                  {pm.openPapersAction}<Icon name="right" />
                </Link>
              </div>
            </section>
          )}
          {latestNote && (
            <section className="home-note" aria-labelledby="home-note-title">
              <span className="home-note-icon" aria-hidden="true"><Icon name="mail" /></span>
              <div>
                <h2 id="home-note-title">{retryMessages[locale].homeNoteHeading}</h2>
                <p>{latestNote.text}</p>
              </div>
            </section>
          )}
          </>
        ) : (
          <div className="card empty-card"><p>{m.noPreviewData}</p></div>
        )
      ) : (showPaper ? <section className="paper-preview card" aria-labelledby="sample-paper-title">
        <span className="paper-icon tint-sky"><Icon name="book" /></span>
        <div><span className="pill tint-sky">{m.samplePaper}</span>
          <h2 id="sample-paper-title">TIMO {m.grade} 2 · {m.qualifier} · {m.paperNumber}</h2>
        </div>
        <div className="paper-actions">
          <Link className="button button-primary" href="/attempts/sample-qualifier">{m.tryPaper}<Icon name="right" /></Link>
          <Link className="button button-line" href="/attempts/sample-qualifier?mode=mock">{m.tryMock}</Link>
        </div>
      </section> : <div className="card empty-card"><p>{paperSection ? m.noGradePaper : m.noPreviewData}</p></div>)}
    </WorkspaceShell>
  );
}

/** Parent settings in the v2 two-column layout: profiles and family, then learning and data. */
function LiveSettings({ initialLearnerId, familyPanel, joined }: {
  initialLearnerId: string;
  familyPanel: ReactNode;
  joined: Record<string, string>;
}) {
  const { learners } = usePreview();
  const [selectedId, setSelectedId] = useState(initialLearnerId);
  const selected = learners.find((profile) => profile.id === selectedId) ?? learners[0];

  return (
    <div className="settings-layout">
      <div className="settings-stack">
        <SettingsLearners joined={joined} />
        {familyPanel}
      </div>
      {selected && <div className="settings-stack">
        <SettingsLearning learner={selected} onSelect={setSelectedId} />
        <SettingsData learner={selected} />
      </div>}
    </div>
  );
}

export function ParentPage({ learnerId, section, settingsPanel, learnerJoined = {}, historyStatus = "ALL", initialDashboard = null, initialHistory = null }: {
  learnerId?: string;
  section: ParentSection;
  settingsPanel?: ReactNode;
  /** When each learner profile was created, keyed by learner ID. */
  learnerJoined?: Record<string, string>;
  historyStatus?: HistoryStatusFilter;
  initialDashboard?: LearnerDashboard | null;
  initialHistory?: LearnerHistory | null;
}) {
  const { locale, m, learners, live, account } = usePreview();
  const learner = learnerId ? learners.find((profile) => profile.id === learnerId) : learners[0];
  if (live && section === "settings" && !learner && !learnerId) {
    return <main className="welcome-screen"><div className="welcome-card card">
      <LanguageSwitch locale={locale} />
      <Brand />
      <h1>{m.settings}</h1>
      <Link className="button button-primary" href="/family">{m.backToFamily}</Link>
      {settingsPanel}
      <SignOutButton locale={locale} />
    </div></main>;
  }
  if (!learner) return <SectionUnavailable />;
  const accountSummary = account
    ? (account.displayName ? `${account.displayName} · ${account.email}` : account.email)
    : `${m.sampleParent} · me.na@example.com`;

  if (live && section !== "settings") {
    return (
      <WorkspaceShell mode="parent" learner={learner} active={section}
        pendingReviewCount={initialDashboard?.pendingReviewCount ?? initialHistory?.counts.pendingReview ?? 0}>
        {section === "overview" ? (
          <ParentOverview key={learner.id} learnerId={learner.id} locale={locale} title={m.overview}
            initialDashboard={initialDashboard} />
        ) : (
          <ParentHistory key={`${learner.id}-${historyStatus}`} learnerId={learner.id} learnerName={learner.name}
            locale={locale} status={historyStatus} initialHistory={initialHistory} />
        )}
      </WorkspaceShell>
    );
  }

  return (
    <WorkspaceShell mode="parent" learner={learner} active={section}>
      <div className="workspace-heading">
        <h1>{m[section]}</h1>
        <p>{section === "settings" ? accountSummary : `${learner.name} · ${m.grade} ${learner.grade}`}</p>
      </div>
      {section === "settings" ? (
        live ? (
          <LiveSettings initialLearnerId={learner.id} familyPanel={settingsPanel} joined={learnerJoined} />
        ) : (
          <div className="settings-stack">
            <div className="card empty-card">
              <p>{m.noPreviewData}</p>
              <Link className="button button-line" href="/family">{m.switchLearner}</Link>
              <Link className="button button-line" href={`/parent/${learner.id}/overview`}>{m.overview}</Link>
            </div>
            <AccountDataCard />
          </div>
        )
      ) : !live && (
        <div className="card empty-card">
          <p>{m.noPreviewData}</p>
          <Link className="button button-line" href="/family">{m.switchLearner}</Link>
          {section !== "overview" && <Link className="button button-line" href={`/parent/${learner.id}/overview`}>{m.overview}</Link>}
        </div>
      )}
    </WorkspaceShell>
  );
}
