"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Brand, LanguageSwitch } from "./branding";
import { Icon, type IconName } from "./icons";
import { usePreview, type Learner } from "./preview-context";
import { RecoveryNotice } from "./ui-states";
import { SignOutButton } from "./family-setup";
import { LearnerEdit } from "./learner-edit";

const childSections = {
  home: ["home", "home", ""],
  papers: ["papers", "book", "/papers"],
  retry: ["reviewTogether", "retry", "/retry"],
  vocabulary: ["vocabulary", "words", "/vocabulary"],
  garden: ["garden", "star", "/garden"],
} as const;

export type ChildSection = keyof typeof childSections;
export type ParentSection = "overview" | "pending" | "history" | "settings";

export function SectionUnavailable({ attempt = false }: { attempt?: boolean }) {
  const { m } = usePreview();
  return <main className="status-page"><RecoveryNotice title={attempt ? m.attemptUnavailable : m.learnerUnavailable}
    link={{ label: m.backToFamily, href: "/family" }} /></main>;
}

type NavigationItem = { key: string; label: string; href: string; icon: IconName };

function WorkspaceShell({ mode, learner, active, children }: {
  mode: "child" | "parent";
  learner: Learner;
  active: ChildSection | ParentSection;
  children: ReactNode;
}) {
  const { locale, m } = usePreview();
  const child = mode === "child";
  const baseChild = `/learn/${learner.id}`;
  const baseParent = `/parent/${learner.id}`;
  const items: NavigationItem[] = child
    ? Object.entries(childSections).map(([key, [label, icon, path]]) => ({ key, label: m[label], icon, href: `${baseChild}${path}` }))
    : [
      { key: "overview", label: m.overview, icon: "chart", href: `${baseParent}/overview` },
      { key: "pending", label: m.pendingReview, icon: "eye", href: `${baseParent}/history?status=pending` },
      { key: "history", label: m.history, icon: "clock", href: `${baseParent}/history` },
      { key: "settings", label: m.settings, icon: "settings", href: `/settings?learner=${learner.id}` },
    ];
  const subtitle = child ? m.childArea : m.parentArea;

  return (
    <div className="workspace-shell" data-mode={mode}>
      <a href="#workspace-main" className="skip-link">{m.skip}</a>
      <aside className="workspace-sidebar">
        <Link className="workspace-brand" href="/family"><Brand subtitle={subtitle} /></Link>
        <nav className="workspace-nav" aria-label={subtitle}>
          {items.map((item) => <Link key={item.key} className="workspace-nav-link" href={item.href}
            aria-current={active === item.key ? "page" : undefined}><Icon name={item.icon} /><span>{item.label}</span></Link>)}
        </nav>
        <div className="workspace-profile">
          <Link className="button button-line switch-mode" href={child ? `${baseParent}/overview` : baseChild}>
            <Icon name={child ? "users" : "swap"} />{child ? m.parentMode : m.childMode}
          </Link>
          <Link className="profile-link" href="/family">
            <span className={`profile-avatar tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
            <span><strong>{learner.name}</strong><small>{m.grade} {learner.grade} · {m.switchLearner}</small></span>
          </Link>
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

export function ChildPage({ learnerId, section }: { learnerId: string; section: ChildSection }) {
  const { m, learners, live } = usePreview();
  const learner = learners.find((profile) => profile.id === learnerId);
  if (!learner) return <SectionUnavailable />;
  const paperSection = section === "home" || section === "papers";
  const showPaper = paperSection && learner.id === "na";

  return (
    <WorkspaceShell mode="child" learner={learner} active={section}>
      <div className="workspace-heading">
        <span className="pill tint-leaf">{m.grade} {learner.grade}</span>
        <h1>{section === "home" ? `${m.greeting}, ${learner.name}!` : m[childSections[section][0]]}</h1>
      </div>
      {!live && (showPaper ? <section className="paper-preview card" aria-labelledby="sample-paper-title">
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

export function ParentPage({ learnerId, section, settingsPanel }: {
  learnerId?: string; section: ParentSection; settingsPanel?: ReactNode;
}) {
  const { locale, m, learners, live } = usePreview();
  const learner = learnerId ? learners.find((profile) => profile.id === learnerId) : learners[0];
  if (live && section === "settings" && !learner && !learnerId) {
    return <main className="welcome-screen"><div className="welcome-card card">
      <Brand />
      <h1>{m.settings}</h1>
      <Link className="button button-primary" href="/family">{m.backToFamily}</Link>
      {settingsPanel}
      <SignOutButton locale={locale} />
    </div></main>;
  }
  if (!learner) return <SectionUnavailable />;
  const heading = section === "pending" ? m.pendingReview : m[section];

  return (
    <WorkspaceShell mode="parent" learner={learner} active={section}>
      <div className="workspace-heading">
        <h1>{heading}</h1>
        <p>{learner.name} · {m.grade} {learner.grade}</p>
      </div>
      {live && section === "settings" ? <>{settingsPanel}<LearnerEdit key={learner.id} learner={learner} /></> : !live && <div className="card empty-card">
        <p>{m.noPreviewData}</p>
        <Link className="button button-line" href="/family">{m.switchLearner}</Link>
        {section !== "overview" && <Link className="button button-line" href={`/parent/${learner.id}/overview`}>{m.overview}</Link>}
      </div>}
    </WorkspaceShell>
  );
}
