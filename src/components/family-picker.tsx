"use client";

import Link from "next/link";
import { useRef } from "react";
import { AddLearnerDialog } from "./add-learner-dialog";
import { Brand, LanguageSwitch } from "./branding";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";
import { authMessages } from "@/lib/auth-messages";
import { familyMessages } from "@/lib/family-messages";

export function FamilyPicker({ existingFamilyNotice = false, progress }: {
  existingFamilyNotice?: boolean;
  progress?: Record<string, { studyDays: number; stars: number }>;
}) {
  const { locale, m, learners, live, notices } = usePreview();
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <main className="family-screen">
      <div className="family-content">
        <LanguageSwitch locale={locale} />
        <Brand />
        <h1>{m.familyTitle}</h1>
        {live && existingFamilyNotice && <p role="status">{familyMessages[locale].alreadyJoined}</p>}
        {live && notices.promoted && <p role="status">{familyMessages[locale].promoted}</p>}
        {live && notices.transferOffered && <p role="status">
          {familyMessages[locale].transferReceived}{" "}
          <Link className="button button-line" href="/settings">{authMessages[locale].settings}</Link>
        </p>}
        <p className="family-prompt">{learners.length ? m.familyPrompt : m.emptyFamily}</p>
        <ul className="learner-cards">
          {learners.map((learner) => {
            // A profile added just now has no server totals yet.
            const totals = progress ? progress[learner.id] ?? { studyDays: 0, stars: 0 } : learner.progress;
            return (
            <li key={learner.id}>
              <Link href={`/learn/${learner.id}`} className="learner-card">
                <span className={`learner-face tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
                <strong>{learner.name}</strong>
                <span className="learner-grade">{m.grade} {learner.grade}</span>
                {totals && <span className="learner-progress">
                  <span className="pill tint-sun" aria-label={`${totals.studyDays} ${m.studyDays}`}><span aria-hidden="true">🔥 {totals.studyDays}</span></span>
                  <span className="pill tint-leaf" aria-label={`${totals.stars} ${m.stars}`}><span aria-hidden="true">★ {totals.stars}</span></span>
                </span>}
              </Link>
            </li>
            );
          })}
          <li><button type="button" className="learner-card add-learner" onClick={() => dialog.current?.showModal()}>
            <span className="learner-face"><Icon name="plus" /></span><strong>{m.addLearner}</strong>
          </button></li>
        </ul>
        <Link className="button family-parent" href={learners.length ? `/parent/${learners[0].id}/overview` : "/settings"}>
          <Icon name="users" />{m.parentMode}
        </Link>
        {!live && <p className="sample-note">{m.sampleOnly}</p>}
      </div>

      <AddLearnerDialog ref={dialog} />
    </main>
  );
}
