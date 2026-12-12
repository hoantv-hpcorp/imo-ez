"use client";

import Link from "next/link";
import type { InsightMessages } from "@/lib/insight-messages";
import type { AttemptSummary } from "@/lib/insight-types";
import { usePreview } from "./preview-context";

/** A study date as `DD/MM`, the format used by the v2 dashboard. */
export function formatShortDate(date: string) {
  const [, month, day] = date.split("-");
  return `${day}/${month}`;
}

export function LearnerSwitch({ learnerId, section, query = "" }: {
  learnerId: string; section: "overview" | "history"; query?: string;
}) {
  const { learners, m } = usePreview();
  if (learners.length < 2) return null;
  return (
    <nav className="insight-kids" aria-label={m.switchLearner}>
      {learners.map((learner) => (
        <Link key={learner.id} className="insight-kid" href={`/parent/${learner.id}/${section}${query}`}
          aria-current={learner.id === learnerId ? "page" : undefined}>
          <span className={`insight-kid-avatar tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
          {`${learner.name} · ${m.grade} ${learner.grade}`}
        </Link>
      ))}
    </nav>
  );
}

export function StatusPill({ attempt, t }: { attempt: AttemptSummary; t: InsightMessages }) {
  if (attempt.status === "IN_PROGRESS") return <span className="pill tint-sky">{t.resumeAction}</span>;
  if (attempt.status === "SUBMITTED") return <span className="pill tint-sun">{t.pendingStatus}</span>;
  return <span className="pill tint-leaf">{t.reviewedStatus}</span>;
}
