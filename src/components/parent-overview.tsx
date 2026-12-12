"use client";

import Link from "next/link";
import { useState } from "react";
import { mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { insightMessages, type InsightMessages } from "@/lib/insight-messages";
import type {
  AttemptSummary,
  CalendarDay,
  LearnerDashboard,
  Recommendation,
} from "@/lib/insight-types";
import type { Locale } from "@/lib/messages";
import { formatPaperTitle, topicLabel } from "@/lib/paper-types";
import { Icon, type IconName } from "./icons";
import { LearnerSwitch, StatusPill, formatShortDate } from "./parent-insight-parts";
import { LoadingNotice, RecoveryNotice } from "./ui-states";

function newKey() {
  return crypto.randomUUID();
}

function Kpi({ icon, label, children, delta, tone }: {
  icon: IconName; label: string; children: React.ReactNode; delta: string; tone: "up" | "dn" | "flat";
}) {
  return (
    <div className="card insight-kpi">
      <div className="insight-kpi-label"><Icon name={icon} />{label}</div>
      <div className="insight-num insight-kpi-num">{children}</div>
      <div className={`insight-delta is-${tone}`}>{delta}</div>
    </div>
  );
}

function deltaTone(delta: number): "up" | "dn" | "flat" {
  return delta > 0 ? "up" : delta < 0 ? "dn" : "flat";
}

function Duration({ seconds, t }: { seconds: number; t: InsightMessages }) {
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0
    ? <>{hours}<small>{t.hours}</small> {minutes}<small>{t.minutesShort}</small></>
    : <>{minutes}<small>{t.minutesShort}</small></>;
}

const chart = { left: 40, right: 588, top: 20, bottom: 196 };

function dayIndex(start: string, date: string) {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
}

function TrendChart({ dashboard, locale, t }: { dashboard: LearnerDashboard; locale: Locale; t: InsightMessages }) {
  const [view, setView] = useState<"score" | "time">("score");
  const span = Math.max(1, dashboard.dailyActivity.length - 1);
  const xOf = (date: string) => chart.left + 20 + (dayIndex(dashboard.window.start, date) / span) * (chart.right - chart.left - 40);
  const yOfPercent = (percent: number) => chart.bottom - (Math.min(100, Math.max(0, percent)) / 100) * (chart.bottom - chart.top);
  const ticks = [0, 10, 20, span].map((index) => dashboard.dailyActivity[Math.min(index, dashboard.dailyActivity.length - 1)].date);

  // Same-day submissions are spread slightly so each point stays visible.
  const sameDay = new Map<string, number>();
  const points = dashboard.trend.map((point) => {
    const seen = sameDay.get(point.studyDate) ?? 0;
    sameDay.set(point.studyDate, seen + 1);
    return { ...point, x: xOf(point.studyDate) + seen * 6, y: yOfPercent(point.percent) };
  });
  const latest = points.at(-1);
  const line = points.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const retake = dashboard.retakeSeries?.points.map((point, index) => {
    const placed = points.find((candidate) => candidate.attemptId === point.attemptId);
    return `${index ? "L" : "M"}${(placed?.x ?? xOf(point.studyDate)).toFixed(1)} ${yOfPercent(point.percent).toFixed(1)}`;
  }).join(" ");

  const maxMinutes = Math.max(10, ...dashboard.dailyActivity.map((day) => Math.ceil(day.activeSeconds / 60)));
  const minuteScale = Math.ceil(maxMinutes / 4 / 5) * 5 * 4;
  const barWidth = (chart.right - chart.left - 40) / (span + 1) * 0.7;
  const latestLabel = latest
    ? `${formatPaperTitle(latest.paper, locale).split(" · ").at(-1)} · ${latest.percent}${latest.provisional ? ` (${t.provisionalTag})` : ""}`
    : "";
  const labelWidth = Math.max(80, latestLabel.length * 6.6 + 20);
  const labelX = latest ? Math.min(Math.max(chart.left, latest.x - labelWidth / 2), chart.right - labelWidth) : 0;

  return (
    <div className="card">
      <div className="insight-card-title">
        <h2>{t.scoreTrend}</h2><span className="new-tag">{t.newTag}</span>
        <div className="insight-seg" role="group" aria-label={t.scoreTrend}>
          <button type="button" className={view === "score" ? "on" : undefined} aria-pressed={view === "score"} onClick={() => setView("score")}>{t.scoreTab}</button>
          <button type="button" className={view === "time" ? "on" : undefined} aria-pressed={view === "time"} onClick={() => setView("time")}>{t.timeTab}</button>
        </div>
      </div>
      {view === "score" && points.length === 0 ? (
        <p className="insight-empty-line">{t.noTrend}</p>
      ) : (
        <svg className="insight-chart" viewBox="0 0 600 220" preserveAspectRatio="none" role="img"
          aria-label={view === "score" ? t.chartLabel(points.length) : t.timeChartLabel}>
          <g stroke="#E5E1D5" strokeWidth="1">
            {[0, 1, 2, 3].map((step) => {
              const y = chart.top + step * ((chart.bottom - chart.top) / 3);
              return <line key={step} x1={chart.left} y1={y} x2={chart.right} y2={y} />;
            })}
          </g>
          {[0, 1, 2, 3].map((step) => {
            const value = view === "score" ? Math.round(100 - step * (100 / 3)) : Math.round(minuteScale - step * (minuteScale / 3));
            return <text key={step} x="4" y={chart.top + 4 + step * ((chart.bottom - chart.top) / 3)}>{value}</text>;
          })}
          {view === "score" ? (
            <>
              {points.length > 1 && latest && (
                <path d={`${line} L${latest.x.toFixed(1)} ${chart.bottom} L${points[0].x.toFixed(1)} ${chart.bottom}Z`} fill="#1E8A5A" opacity=".08" />
              )}
              <path d={line} fill="none" stroke="#1E8A5A" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
              {retake && <path d={retake} fill="none" stroke="#3A8AD6" strokeWidth="2" strokeDasharray="5 5" />}
              <g fill="#fff" stroke="#1E8A5A" strokeWidth="3">
                {points.map((point) => (
                  <circle key={point.attemptId} cx={point.x} cy={point.y} r={point === latest ? 6 : 5}
                    fill={point === latest ? "#1E8A5A" : "#fff"}>
                    <title>{`${formatPaperTitle(point.paper, locale)} · ${formatShortDate(point.studyDate)} · ${point.percent}${point.provisional ? ` (${t.provisionalTag})` : ""}`}</title>
                  </circle>
                ))}
              </g>
              {latest && (
                <g transform={`translate(${labelX.toFixed(1)} ${latest.y < 60 ? latest.y + 14 : latest.y - 42})`}>
                  <rect width={labelWidth} height="26" rx="8" fill="#1D2B24" />
                  <text x="10" y="17" className="insight-chart-label">{latestLabel}</text>
                </g>
              )}
            </>
          ) : (
            <g fill="#1E8A5A">
              {dashboard.dailyActivity.map((day) => {
                const minutes = day.activeSeconds / 60;
                if (minutes <= 0) return null;
                const height = (minutes / minuteScale) * (chart.bottom - chart.top);
                return (
                  <rect key={day.date} x={xOf(day.date) - barWidth / 2} y={chart.bottom - height} width={barWidth} height={height} rx="2">
                    <title>{`${formatShortDate(day.date)} · ${t.minutes(Math.round(minutes))}`}</title>
                  </rect>
                );
              })}
            </g>
          )}
          {ticks.map((date, index) => <text key={`${date}-${index}`} x={xOf(date) - 12} y="214">{formatShortDate(date)}</text>)}
        </svg>
      )}
      <div className="insight-legend">
        {view === "score" ? (
          <>
            <span><i className="insight-legend-line" />{t.scoreLegend}</span>
            {dashboard.retakeSeries && (
              <span><i className="insight-legend-dash" />
                {t.retakeLegend(formatPaperTitle(dashboard.retakeSeries.paper, locale).split(" · ").at(-1) ?? "")}</span>
            )}
          </>
        ) : <span><i className="insight-legend-line" />{t.timeLegend}</span>}
      </div>
    </div>
  );
}

function RecommendationCard({ learnerId, recommendation, locale, t }: {
  learnerId: string; recommendation: Recommendation; locale: Locale; t: InsightMessages;
}) {
  const initiallyAssigned = (recommendation.kind === "TOPIC_RETRY" || recommendation.kind === "TOPIC_PAPER")
    && recommendation.assigned;
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">(initiallyAssigned ? "done" : "idle");
  // Vocabulary words come from the child's VI reveals; there is nothing for the parent to assign.
  if (recommendation.kind === "VOCABULARY") {
    return (
      <div className="insight-alert tone-sun">
        <div className="insight-alert-icon"><Icon name="words" /></div>
        <div>
          <b>{t.vocabularyRecTitle}</b>
          <p>{t.vocabularyRecBody(recommendation.terms)}</p>
        </div>
      </div>
    );
  }
  const topic = topicLabel(recommendation.topic, locale);

  async function assign() {
    if (recommendation.kind !== "TOPIC_RETRY" && recommendation.kind !== "TOPIC_PAPER") return;
    setState("busy");
    try {
      if (recommendation.kind === "TOPIC_RETRY") {
        for (const target of recommendation.targets) {
          await mutate(`/api/attempts/${target.attemptId}/questions/${target.questionId}/retry-assignment`, {}, { key: newKey() });
        }
      } else {
        await mutate(`/api/learners/${learnerId}/paper-assignments/${recommendation.paper.paperId}`, {}, { method: "PUT" });
      }
      setState("done");
    } catch (error) {
      if (!recoverFamilyAccess(error)) setState("error");
    }
  }

  const look = recommendation.kind === "TOPIC_RETRY"
    ? { tone: "berry", icon: "target" as IconName }
    : recommendation.kind === "TOPIC_PAPER"
      ? { tone: "sun", icon: "book" as IconName }
      : { tone: "leaf", icon: "check" as IconName };
  const title = recommendation.kind === "TOPIC_RETRY"
    ? t.retryRecTitle(topic, recommendation.percent)
    : recommendation.kind === "TOPIC_PAPER"
      ? t.paperRecTitle(topic, recommendation.percent)
      : t.strengthTitle(topic);
  const body = recommendation.kind === "TOPIC_RETRY"
    ? t.retryRecBody(recommendation.dueCount, topic)
    : recommendation.kind === "TOPIC_PAPER"
      ? t.paperRecBody(formatPaperTitle(recommendation.paper, locale))
      : t.strengthBody(recommendation.percent);
  const action = recommendation.kind === "TOPIC_RETRY" ? t.retryRecAction : t.paperRecAction;

  return (
    <div className={`insight-alert tone-${look.tone}`}>
      <div className="insight-alert-icon"><Icon name={look.icon} /></div>
      <div>
        <b>{title}</b>
        <p>{body}</p>
        {recommendation.kind !== "TOPIC_STRENGTH" && (state === "done" ? (
          <span className="pill tint-leaf insight-alert-done"><Icon name="check" />{t.assigned}</span>
        ) : (
          <button type="button" className="button button-line button-sm insight-alert-action" disabled={state === "busy"} onClick={assign}>
            {action}
          </button>
        ))}
        {state === "error" && <p className="field-error" role="alert">{t.assignFailed}</p>}
      </div>
    </div>
  );
}

function calendarTitle(day: CalendarDay, t: InsightMessages) {
  const date = formatShortDate(day.date);
  if (day.upcoming) return t.calendarUpcoming(date);
  if (day.vocabularyOnly) return t.calendarVocabulary(date);
  return t.calendarDay(date, day.questionCount);
}

function StudyCalendar({ dashboard, t }: { dashboard: LearnerDashboard; t: InsightMessages }) {
  // Rows are Monday–Sunday and columns are weeks, oldest first, as in the v2 mockup.
  const cells: CalendarDay[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    for (const week of dashboard.calendar) cells.push(week[weekday]);
  }
  return (
    <div className="card">
      <div className="insight-card-title"><h2>{t.calendarTitle}</h2><span className="insight-faint insight-push">{t.calendarWeeks}</span></div>
      <div className="insight-heat" role="list">
        {cells.map((day) => {
          const label = calendarTitle(day, t);
          const level = day.upcoming ? "upcoming" : day.vocabularyOnly ? "vocab" : `l${day.level}`;
          return <i key={day.date} role="listitem" className={`is-${level}`} title={label} aria-label={label} />;
        })}
      </div>
      <p className="insight-note">{t.calendarLegend}</p>
    </div>
  );
}

function RecentAttempts({ dashboard, locale, t }: { dashboard: LearnerDashboard; locale: Locale; t: InsightMessages }) {
  return (
    <div className="card insight-recent">
      <div className="insight-card-title">
        <h2>{t.recentTitle}</h2>
        <Link className="insight-link" href={`/parent/${dashboard.learnerId}/history`}>{t.viewHistory}</Link>
      </div>
      {dashboard.recentAttempts.length === 0 ? <p className="insight-empty-line">{t.noTrend}</p> : (
        <table className="insight-table">
          <thead>
            <tr><th>{t.paperColumn}</th><th>{t.dateColumn}</th><th>{t.timeColumn}</th><th>{t.statusColumn}</th><th>{t.scoreColumn}</th></tr>
          </thead>
          <tbody>
            {dashboard.recentAttempts.map((attempt) => <RecentRow key={attempt.attemptId} attempt={attempt} locale={locale} t={t} />)}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RecentRow({ attempt, locale, t }: { attempt: AttemptSummary; locale: Locale; t: InsightMessages }) {
  const delta = attempt.percent != null && attempt.previousPercent != null ? attempt.percent - attempt.previousPercent : null;
  return (
    <tr>
      <td>
        <Link className="insight-row-link" href={attempt.href}><b>{formatPaperTitle(attempt.paper, locale)}</b></Link>
        {attempt.attemptNumber > 1 && <> <span className="pill tint-paper">{t.attemptNumber(attempt.attemptNumber)}</span></>}
      </td>
      <td data-label={t.dateColumn}>{formatShortDate(attempt.listedOn)}</td>
      <td data-label={t.timeColumn}>{t.minutes(Math.round(attempt.activeDurationSeconds / 60))}</td>
      <td data-label={t.statusColumn}><StatusPill attempt={attempt} t={t} /></td>
      <td data-label={t.scoreColumn}>
        <b>{attempt.percent ?? "–"}</b>
        {attempt.provisional && <span className="insight-faint"> · {t.provisional}</span>}
        {delta != null && delta !== 0 && (
          <span className={`insight-inline-delta is-${deltaTone(delta)}`}> {delta > 0 ? "▲" : "▼"}{Math.abs(delta)}</span>
        )}
      </td>
    </tr>
  );
}

export function ParentOverview({ learnerId, locale, title, initialDashboard }: {
  learnerId: string; locale: Locale; title: string; initialDashboard: LearnerDashboard | null;
}) {
  const t = insightMessages[locale];
  const [dashboard, setDashboard] = useState(initialDashboard);
  const [failed, setFailed] = useState(initialDashboard == null);

  async function reload() {
    setFailed(false);
    try {
      setDashboard(await readApi<LearnerDashboard>(`/api/learners/${learnerId}/dashboard`));
    } catch (error) {
      if (!recoverFamilyAccess(error)) setFailed(true);
    }
  }

  const heading = (
    <div className="insight-topbar">
      <div><h1>{title}</h1><p>{t.overviewSubtitle}</p></div>
      <LearnerSwitch learnerId={learnerId} section="overview" />
    </div>
  );

  if (!dashboard) {
    return <>{heading}{failed
      ? <RecoveryNotice title={t.loadFailed} retry={{ label: t.retry, run: reload }} />
      : <LoadingNotice label={t.loading} />}</>;
  }

  const paperDelta = dashboard.current.paperCount - dashboard.prior.paperCount;
  const averageDelta = dashboard.current.averagePercent != null && dashboard.prior.averagePercent != null
    ? dashboard.current.averagePercent - dashboard.prior.averagePercent
    : null;
  const recommendations = dashboard.recommendations;
  const rated = dashboard.topics.filter((topic) => topic.rated);
  const pendingTopics = dashboard.topics.filter((topic) => !topic.rated);

  return (
    <div className="insight-page">
      {heading}
      {!dashboard.hasAttempts && (
        <section className="card insight-empty-card" aria-labelledby="insight-empty-title">
          <span className="paper-icon tint-leaf"><Icon name="book" /></span>
          <div>
            <h2 id="insight-empty-title">{t.emptyTitle}</h2>
            <p>{t.emptyBody}</p>
          </div>
          <Link className="button button-primary" href={`/learn/${learnerId}/papers`}>{t.openCatalog}<Icon name="right" /></Link>
        </section>
      )}

      <div className="insight-grid insight-g4">
        <Kpi icon="book" label={t.papersDone} delta={t.vsPrior(paperDelta)} tone={deltaTone(paperDelta)}>
          {dashboard.current.paperCount}
        </Kpi>
        <Kpi icon="target" label={t.averageScore}
          delta={averageDelta != null ? t.pointDelta(averageDelta) : dashboard.current.averagePercent == null ? t.noAverage : t.noPriorAverage}
          tone={averageDelta == null ? "flat" : deltaTone(averageDelta)}>
          {dashboard.current.averagePercent == null ? "–" : <>{dashboard.current.averagePercent}<small>/100</small></>}
        </Kpi>
        <Kpi icon="timer" label={t.paperTime} delta={t.studyDays(dashboard.current.studyDays)}
          tone={dashboard.current.studyDays > 0 ? "up" : "flat"}>
          <Duration seconds={dashboard.current.activeSeconds} t={t} />
        </Kpi>
        <Kpi icon="retry" label={t.retryDone} delta={t.retryDue(dashboard.retry.dueCount)}
          tone={dashboard.retry.dueCount > 0 ? "dn" : "flat"}>
          {dashboard.retry.graduatedCount}<small>/{dashboard.retry.trackedCount}</small>
        </Kpi>
      </div>

      <div className="insight-grid insight-split">
        <TrendChart dashboard={dashboard} locale={locale} t={t} />
        <div className="card">
          <div className="insight-card-title"><h2>{t.recommendations}</h2><Icon name="sparkle" /></div>
          {recommendations.length === 0 ? <p className="insight-empty-line">{t.noRecommendations}</p> : (
            <div className="insight-alerts">
              {recommendations.map((recommendation) => (
                <RecommendationCard
                  key={recommendation.kind === "VOCABULARY" ? recommendation.kind : `${recommendation.kind}-${recommendation.topic}`} learnerId={learnerId}
                  recommendation={recommendation} locale={locale} t={t} />
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="insight-grid insight-g2">
        <div className="card">
          <div className="insight-card-title"><h2>{t.topicsTitle}</h2><span className="new-tag">{t.newTag}</span></div>
          {dashboard.topics.length === 0 ? <p className="insight-empty-line">{t.noTopics}</p> : (
            <div className="insight-topics">
              {rated.map((topic) => {
                const tone = topic.percent! >= 80 ? "leaf" : topic.percent! >= 60 ? "sun" : "berry";
                return (
                  <div key={topic.topic} className="insight-trow">
                    <span>{topicLabel(topic.topic, locale)}</span>
                    <div className={`insight-bar tone-${tone}`} role="img" aria-label={`${topic.percent}%`}><i style={{ width: `${topic.percent}%` }} /></div>
                    <b>{topic.percent}%</b>
                  </div>
                );
              })}
              {pendingTopics.map((topic) => (
                <div key={topic.topic} className="insight-trow is-pending">
                  <span>{topicLabel(topic.topic, locale)}</span>
                  <div className="insight-bar"><i style={{ width: `${(topic.totalCount / dashboard.minimumTopicOutcomes) * 100}%` }} /></div>
                  <b>{t.topicPending(topic.totalCount, dashboard.minimumTopicOutcomes)}</b>
                </div>
              ))}
              {pendingTopics.length > 0 && <p className="insight-note">{t.topicPendingNote(dashboard.minimumTopicOutcomes)}</p>}
            </div>
          )}
        </div>
        <StudyCalendar dashboard={dashboard} t={t} />
      </div>

      <RecentAttempts dashboard={dashboard} locale={locale} t={t} />
    </div>
  );
}

