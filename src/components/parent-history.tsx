"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { readApi, recoverFamilyAccess } from "@/lib/client-api";
import { insightMessages, type InsightMessages } from "@/lib/insight-messages";
import type {
  AttemptSummary,
  ComparisonAttempt,
  HistoryStatusFilter,
  LearnerHistory,
  PaperComparison,
} from "@/lib/insight-types";
import type { Locale } from "@/lib/messages";
import { formatPaperTitle, formatPoints, topicLabel, type SystemVerdictValue } from "@/lib/paper-types";
import { studyDateOf } from "@/lib/study-day";
import { Icon } from "./icons";
import { LearnerSwitch, StatusPill, formatShortDate } from "./parent-insight-parts";
import { LoadingNotice, RecoveryNotice } from "./ui-states";

const filters: { status: HistoryStatusFilter; query: string; label: (t: InsightMessages) => string }[] = [
  { status: "ALL", query: "", label: (t) => t.filterAll },
  { status: "PENDING_REVIEW", query: "?status=pending", label: (t) => t.filterPending },
  { status: "UNFINISHED", query: "?status=unfinished", label: (t) => t.filterUnfinished },
];

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <span />;
  const step = 86 / (values.length - 1);
  const d = values.map((value, index) => `${index ? "L" : "M"}${(2 + index * step).toFixed(1)} ${(32 - (value / 100) * 30).toFixed(1)}`).join(" ");
  return (
    <svg className="history-spark" viewBox="0 0 90 34" aria-hidden="true">
      <path d={d} fill="none" stroke="#1E8A5A" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HistoryRow({ attempt, locale, t }: { attempt: AttemptSummary; locale: Locale; t: InsightMessages }) {
  const date = new Date(`${attempt.listedOn}T00:00:00Z`);
  const minutes = Math.round(attempt.activeDurationSeconds / 60);
  const meta: string[] = [];
  if (attempt.status === "IN_PROGRESS") meta.push(t.inProgressMeta(attempt.answeredCount, attempt.totalCount));
  meta.push(t.minutes(minutes));
  if (attempt.mode === "MOCK") meta.push(t.mockMeta);
  if (attempt.submissionReason === "DEADLINE") meta.push(t.deadlineMeta);
  if (attempt.flaggedCount > 0) meta.push(t.flaggedMeta(attempt.flaggedCount));
  if (attempt.status === "REVIEWED") meta.push(t.reviewedBy(attempt.reviewedByLabel));

  return (
    <Link className="history-row" href={attempt.href}>
      <div className="history-date"><b>{String(date.getUTCDate()).padStart(2, "0")}</b><span>{t.weekdays[date.getUTCDay()]}</span></div>
      <div className="history-main">
        <h3>
          {formatPaperTitle(attempt.paper, locale)}
          {attempt.attemptNumber > 1 && <> <span className="pill tint-paper">{t.attemptNumber(attempt.attemptNumber)}</span></>}
        </h3>
        <div className="history-meta">{meta.map((item) => <span key={item}>{item}</span>)}</div>
      </div>
      <Spark values={attempt.paperTrend} />
      {attempt.status === "IN_PROGRESS" ? (
        <div className="history-score"><StatusPill attempt={attempt} t={t} /></div>
      ) : (
        <div className="history-score">
          <span className="insight-num history-score-num">{formatPoints(attempt.effectivePoints ?? "0")}</span>
          <small>/{formatPoints(attempt.maxPoints ?? "0")}</small>
          <div><StatusPill attempt={attempt} t={t} /></div>
        </div>
      )}
    </Link>
  );
}

function verdictCell(verdict: SystemVerdictValue, t: InsightMessages) {
  if (verdict === "CORRECT") return <td className="cmp-ok" aria-label={t.verdictCorrect}>✓</td>;
  if (verdict === "BLANK") return <td className="cmp-blank" aria-label={t.verdictBlank}>–</td>;
  return <td className="cmp-no" aria-label={t.verdictIncorrect}>✕</td>;
}

function attemptOption(attempt: ComparisonAttempt, t: InsightMessages) {
  return `${t.attemptNumber(attempt.attemptNumber)} · ${formatShortDate(studyDateOf(new Date(attempt.submittedAt)))} · ${attempt.percent}%`;
}

function Comparison({ history, locale, t, onClose }: {
  history: LearnerHistory; locale: Locale; t: InsightMessages; onClose: () => void;
}) {
  const papers = history.comparablePapers;
  const defaultPaper = papers.find((paper) => paper.submittedCount >= 2) ?? papers[0];
  const [paperId, setPaperId] = useState(defaultPaper.paper.paperId);
  const [pair, setPair] = useState<{ earlier: string; later: string } | null>(null);
  const [comparison, setComparison] = useState<PaperComparison | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ paperId });
    if (pair) {
      params.set("earlierAttemptId", pair.earlier);
      params.set("laterAttemptId", pair.later);
    }
    readApi<PaperComparison>(`/api/learners/${history.learnerId}/comparison?${params}`).then(
      (result) => { if (active) { setComparison(result); setFailed(false); } },
      (error) => { if (active && !recoverFamilyAccess(error)) setFailed(true); },
    );
    return () => { active = false; };
  }, [history.learnerId, paperId, pair, attempt]);

  const paperName = (comparison ? formatPaperTitle(comparison.paper, locale) : formatPaperTitle(defaultPaper.paper, locale))
    .split(" · ").at(-1) ?? "";
  const changed = comparison?.eligible
    ? comparison.questions.filter((question) => !(question.earlier === "CORRECT" && question.later === "CORRECT"))
    : [];
  const bothCorrect = comparison?.eligible ? comparison.questions.length - changed.length : 0;

  function choose(side: "earlier" | "later", attemptId: string) {
    if (!comparison?.eligible) return;
    const next = { earlier: comparison.earlier.attemptId, later: comparison.later.attemptId, [side]: attemptId };
    if (next.earlier === next.later) return;
    setPair(next);
  }

  return (
    <section className="card history-compare" aria-labelledby="history-compare-title">
      <div className="insight-card-title">
        <h2 id="history-compare-title">{t.compareTitle(paperName)}</h2>
        <span className="new-tag">{t.newTag}</span>
        <button type="button" className="insight-link insight-push history-compare-close" onClick={onClose}>{t.close}</button>
      </div>
      <div className="history-compare-pickers">
        {papers.length > 1 && (
          <label>
            <span>{t.comparePaper}</span>
            <select className="input" value={paperId} onChange={(event) => { setPair(null); setComparison(null); setPaperId(event.target.value); }}>
              {papers.map((paper) => (
                <option key={paper.paper.paperId} value={paper.paper.paperId}>
                  {formatPaperTitle(paper.paper, locale)} ({paper.submittedCount})
                </option>
              ))}
            </select>
          </label>
        )}
        {comparison?.eligible && comparison.submissions.length > 2 && (["earlier", "later"] as const).map((side) => (
          <label key={side}>
            <span>{side === "earlier" ? t.compareEarlier : t.compareLater}</span>
            <select className="input" value={comparison[side].attemptId} onChange={(event) => choose(side, event.target.value)}>
              {comparison.submissions.map((submission) => (
                <option key={submission.attemptId} value={submission.attemptId}
                  disabled={submission.attemptId === comparison[side === "earlier" ? "later" : "earlier"].attemptId}>
                  {attemptOption(submission, t)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {failed ? <RecoveryNotice title={t.loadFailed} retry={{ label: t.retry, run: () => setAttempt((count) => count + 1) }} />
        : !comparison ? <LoadingNotice label={t.loading} />
          : !comparison.eligible ? <p className="insight-empty-line">{t.ineligible(comparison.submittedCount, comparison.requiredCount)}</p>
            : (
              <>
                <div className="history-compare-cards">
                  {([comparison.earlier, comparison.later] as const).map((attempt, index) => (
                    <div key={attempt.attemptId} className="card history-compare-card">
                      <div className="insight-faint">
                        {t.attemptCaption(attempt.attemptNumber, formatShortDate(studyDateOf(new Date(attempt.submittedAt))),
                          Math.round(attempt.activeDurationSeconds / 60))}
                        {attempt.provisional && ` · ${t.provisional}`}
                      </div>
                      <div className={`insight-num history-compare-num${index === 1 && comparison.percentagePointDifference > 0 ? " is-up" : ""}`}>
                        {attempt.percent}%
                        {index === 1 && <span className="history-compare-delta">{t.pointDifference(comparison.percentagePointDifference)}</span>}
                      </div>
                    </div>
                  ))}
                </div>
                {comparison.versionChanged && <p className="insight-note history-version-note">{t.versionChanged(comparison.sharedQuestionCount)}</p>}
                {changed.length === 0 ? <p className="insight-note">{t.noDifferences}</p> : (
                  <table className="history-compare-table">
                    <thead>
                      <tr><th>{t.questionColumn}</th><th>{t.attemptNumber(comparison.earlier.attemptNumber)}</th><th>{t.attemptNumber(comparison.later.attemptNumber)}</th></tr>
                    </thead>
                    <tbody>
                      {changed.map((question) => (
                        <tr key={question.questionId}>
                          <td>{t.questionRow(question.number, topicLabel(question.topic, locale))}</td>
                          {verdictCell(question.earlier, t)}
                          {verdictCell(question.later, t)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {bothCorrect > 0 && changed.length > 0 && <p className="insight-note">{t.bothCorrect(bothCorrect)}</p>}
              </>
            )}
    </section>
  );
}

export function ParentHistory({ learnerId, learnerName, locale, status, initialHistory }: {
  learnerId: string;
  learnerName: string;
  locale: Locale;
  status: HistoryStatusFilter;
  initialHistory: LearnerHistory | null;
}) {
  const t = insightMessages[locale];
  const [history, setHistory] = useState(initialHistory);
  const [failed, setFailed] = useState(initialHistory == null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const query = filters.find((filter) => filter.status === status)?.query ?? "";

  async function reload() {
    setFailed(false);
    try {
      setHistory(await readApi<LearnerHistory>(`/api/learners/${learnerId}/history?status=${status}`));
    } catch (error) {
      if (!recoverFamilyAccess(error)) setFailed(true);
    }
  }

  async function loadMore() {
    if (!history?.nextCursor) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const next = await readApi<LearnerHistory>(
        `/api/learners/${learnerId}/history?status=${status}&cursor=${encodeURIComponent(history.nextCursor)}`);
      const groups = history.monthGroups.map((group) => ({ ...group, attempts: [...group.attempts] }));
      for (const group of next.monthGroups) {
        const last = groups.at(-1);
        if (last && last.month === group.month) last.attempts.push(...group.attempts);
        else groups.push(group);
      }
      setHistory({ ...next, monthGroups: groups });
    } catch (error) {
      if (!recoverFamilyAccess(error)) setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const heading = (
    <div className="insight-topbar">
      <div>
        <h1>{t.historyTitle(learnerName)}</h1>
        {history && <p>{t.historySubtitle(history.counts.all, history.counts.unfinished)}</p>}
      </div>
      <div className="history-tools">
        <LearnerSwitch learnerId={learnerId} section="history" query={query} />
        <nav className="insight-seg" aria-label={t.filterLabel}>
          {filters.map((filter) => (
            <Link key={filter.status} href={`/parent/${learnerId}/history${filter.query}`}
              className={filter.status === status ? "on" : undefined} aria-current={filter.status === status ? "page" : undefined}>
              {filter.label(t)}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );

  if (!history) {
    return <>{heading}{failed
      ? <RecoveryNotice title={t.loadFailed} retry={{ label: t.retry, run: reload }} />
      : <LoadingNotice label={t.loading} />}</>;
  }

  const empty = history.monthGroups.length === 0;
  return (
    <div className="insight-page">
      {heading}
      {history.comparablePapers.length > 0 && (compareOpen ? (
        <Comparison history={history} locale={locale} t={t} onClose={() => setCompareOpen(false)} />
      ) : (
        <button type="button" className="button button-line button-sm history-compare-open" onClick={() => setCompareOpen(true)}>
          <Icon name="chart" />{t.showComparison}
        </button>
      ))}
      {empty ? (
        history.counts.all === 0 ? (
          <section className="card insight-empty-card" aria-labelledby="history-empty-title">
            <span className="paper-icon tint-leaf"><Icon name="book" /></span>
            <div><h2 id="history-empty-title">{t.emptyTitle}</h2><p>{t.emptyBody}</p></div>
            <Link className="button button-primary" href={`/learn/${learnerId}/papers`}>{t.openCatalog}<Icon name="right" /></Link>
          </section>
        ) : (
          <div className="card empty-card"><p>{status === "PENDING_REVIEW" ? t.emptyPending : t.emptyUnfinished}</p></div>
        )
      ) : history.monthGroups.map((group) => (
        <section key={group.month} aria-labelledby={`month-${group.month}`}>
          <h2 id={`month-${group.month}`} className="history-month">{t.month(group.month)}</h2>
          {group.attempts.map((attempt) => <HistoryRow key={attempt.attemptId} attempt={attempt} locale={locale} t={t} />)}
        </section>
      ))}
      {history.nextCursor && (
        <div className="history-more">
          <button type="button" className="button button-line" disabled={loadingMore} onClick={loadMore}>{t.loadMore}</button>
          {moreFailed && <p className="field-error" role="alert">{t.loadFailed}</p>}
        </div>
      )}
    </div>
  );
}
