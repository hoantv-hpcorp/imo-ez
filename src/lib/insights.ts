import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { resourceId } from "./family-commands";
import type {
  AttemptSummary,
  CalendarDay,
  ComparablePaper,
  ComparisonAttempt,
  ComparisonQuestion,
  HistoryStatusFilter,
  InsightPaper,
  LearnerDashboard,
  LearnerHistory,
  PaperComparison,
  Recommendation,
  RetakeSeries,
  ScoreSummary,
  TopicPerformance,
  TrendPoint,
} from "./insight-types";
import type { SystemVerdictValue } from "./paper-types";
import { studyDateOf, studyDateText, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";
import { revealedDeckInTransaction } from "./vocabulary";

/** Dashboard rules from OQ-12. */
const windowDays = 30;
const calendarWeeks = 13;
const minimumTopicOutcomes = 5;
const requiredSubmissions = 2;
/** Topics below this effective accuracy are offered follow-up practice; at or above it they are praised. */
const strengthPercent = 80;
const recentAttemptCount = 5;
const historyPageSize = 30;
const maxRetryTargets = 10;

const dayMs = 24 * 60 * 60 * 1000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * dayMs).toISOString().slice(0, 10);
}

function mondayOf(date: string): string {
  const weekday = (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

/** Effective points as an unrounded percentage of the attempt's stored maximum. */
function percentOf(points: Prisma.Decimal | null, max: Prisma.Decimal | null): number | null {
  if (points == null || max == null) return null;
  const maxValue = Number(max);
  if (!(maxValue > 0)) return null;
  return (Number(points) / maxValue) * 100;
}

function roundPercent(value: number): number {
  return Math.round(value);
}

async function requireLearner(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true, grade: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
  return learner;
}

const attemptSelect = {
  id: true,
  paperId: true,
  paperVersionId: true,
  attemptNumber: true,
  mode: true,
  status: true,
  startedAt: true,
  submittedAt: true,
  submissionReason: true,
  activeDurationSeconds: true,
  systemPoints: true,
  effectivePoints: true,
  maxPoints: true,
  reviewedByAccountId: true,
  paper: { select: { competitionCode: true } },
  paperVersion: {
    select: { grade: true, year: true, round: true, title: true, number: true, _count: { select: { questions: true } } },
  },
  answers: { select: { optionId: true, textAnswer: true, flagged: true } },
} satisfies Prisma.AttemptSelect;

type AttemptRow = Prisma.AttemptGetPayload<{ select: typeof attemptSelect }>;

function paperOf(row: Pick<AttemptRow, "paperId" | "paper" | "paperVersion">): InsightPaper {
  return {
    paperId: row.paperId,
    competitionCode: row.paper.competitionCode,
    grade: row.paperVersion.grade,
    year: row.paperVersion.year,
    round: row.paperVersion.round,
    title: row.paperVersion.title,
    number: row.paperVersion.number,
  };
}

function isFinished(row: AttemptRow): row is AttemptRow & { submittedAt: Date } {
  return row.status !== "IN_PROGRESS" && row.submittedAt != null;
}

function effectiveOf(row: AttemptRow) {
  return row.effectivePoints ?? row.systemPoints;
}

/** History lists finished attempts by submission time and unfinished ones by start time (FR-31). */
function listedAt(row: AttemptRow): Date {
  return isFinished(row) ? row.submittedAt : row.startedAt;
}

function newestFirst(a: AttemptRow, b: AttemptRow): number {
  const delta = listedAt(b).getTime() - listedAt(a).getTime();
  return delta !== 0 ? delta : b.id.localeCompare(a.id);
}

async function loadAttempts(tx: Prisma.TransactionClient, familyId: string, learnerId: string, paperId?: string) {
  return tx.attempt.findMany({
    where: { familyId, learnerId, ...(paperId ? { paperId } : {}) },
    select: attemptSelect,
  });
}

async function actorLabels(tx: Prisma.TransactionClient, rows: AttemptRow[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(rows.map((row) => row.reviewedByAccountId).filter((id): id is string => id != null))];
  const labels = new Map<string, string | null>();
  for (const id of ids) {
    const [row] = await tx.$queryRaw<{ label: string | null }[]>`
      select imo_private.family_actor_label(${id}::uuid) as label
    `;
    labels.set(id, row?.label ?? null);
  }
  return labels;
}

/** Builds summaries with each paper's same-paper trend taken from the full retained history. */
function summarizer(all: AttemptRow[], labels: Map<string, string | null>) {
  const submissionsByPaper = new Map<string, AttemptRow[]>();
  for (const row of all) {
    if (!isFinished(row)) continue;
    const list = submissionsByPaper.get(row.paperId) ?? [];
    list.push(row);
    submissionsByPaper.set(row.paperId, list);
  }
  for (const list of submissionsByPaper.values()) {
    list.sort((a, b) => a.submittedAt!.getTime() - b.submittedAt!.getTime() || a.attemptNumber - b.attemptNumber);
  }

  return (row: AttemptRow): AttemptSummary => {
    const finished = isFinished(row);
    const raw = finished ? percentOf(effectiveOf(row), row.maxPoints) : null;
    let paperTrend: number[] = [];
    let previousPercent: number | null = null;
    if (finished) {
      const list = submissionsByPaper.get(row.paperId) ?? [];
      const upTo = list.slice(0, list.findIndex((item) => item.id === row.id) + 1);
      paperTrend = upTo
        .map((item) => percentOf(effectiveOf(item), item.maxPoints))
        .filter((value): value is number => value != null)
        .map(roundPercent);
      const previous = upTo.length >= 2 ? upTo[upTo.length - 2] : null;
      const previousRaw = previous ? percentOf(effectiveOf(previous), previous.maxPoints) : null;
      previousPercent = previousRaw == null ? null : roundPercent(previousRaw);
    }
    const effective = finished ? effectiveOf(row) : null;
    return {
      attemptId: row.id,
      paperVersionId: row.paperVersionId,
      paper: paperOf(row),
      attemptNumber: row.attemptNumber,
      mode: row.mode,
      status: row.status,
      startedAt: row.startedAt.toISOString(),
      submittedAt: row.submittedAt?.toISOString() ?? null,
      submissionReason: row.submissionReason,
      listedOn: studyDateOf(listedAt(row)),
      activeDurationSeconds: row.activeDurationSeconds,
      answeredCount: row.answers.filter((answer) => answer.optionId != null || (answer.textAnswer?.trim().length ?? 0) > 0).length,
      totalCount: row.paperVersion._count.questions,
      flaggedCount: row.answers.filter((answer) => answer.flagged).length,
      effectivePoints: effective?.toFixed(2) ?? null,
      maxPoints: finished ? (row.maxPoints?.toFixed(2) ?? null) : null,
      percent: raw == null ? null : roundPercent(raw),
      provisional: row.status === "SUBMITTED",
      reviewedByLabel: row.reviewedByAccountId ? (labels.get(row.reviewedByAccountId) ?? null) : null,
      paperTrend,
      previousPercent,
      href: finished ? `/parent/review/${row.id}` : `/attempts/${row.id}`,
    };
  };
}

// ---------------------------------------------------------------------------------------------
// History (FR-31)

const historyStatuses: readonly HistoryStatusFilter[] = ["ALL", "PENDING_REVIEW", "UNFINISHED"];

function parseCursor(raw: string | null): { at: number; id: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (value && typeof value === "object" && "at" in value && "id" in value) {
      const { at, id } = value as { at: unknown; id: unknown };
      if (typeof at === "number" && Number.isFinite(at) && typeof id === "string" && id.length <= 64) return { at, id };
    }
  } catch {}
  throw new ApiProblem(422, "INVALID_INPUT", { fields: { cursor: "INVALID_CURSOR" } });
}

function encodeCursor(row: AttemptRow): string {
  return Buffer.from(JSON.stringify({ at: listedAt(row).getTime(), id: row.id })).toString("base64url");
}

export function getLearnerHistory(
  account: VerifiedAccount,
  learnerParam: string,
  params: URLSearchParams,
): Promise<LearnerHistory> {
  const learnerId = resourceId(learnerParam);
  const statusParam = params.get("status") ?? "ALL";
  if (!historyStatuses.includes(statusParam as HistoryStatusFilter)) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { status: "INVALID_STATUS" } });
  }
  const status = statusParam as HistoryStatusFilter;
  const cursor = parseCursor(params.get("cursor"));

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    await requireLearner(tx, member.familyId, learnerId);
    const all = await loadAttempts(tx, member.familyId, learnerId);
    all.sort(newestFirst);

    const matches = (row: AttemptRow) => status === "ALL"
      || (status === "PENDING_REVIEW" && row.status === "SUBMITTED")
      || (status === "UNFINISHED" && row.status === "IN_PROGRESS");
    let rows = all.filter(matches);
    if (cursor) {
      rows = rows.filter((row) => {
        const at = listedAt(row).getTime();
        return at < cursor.at || (at === cursor.at && row.id.localeCompare(cursor.id) < 0);
      });
    }
    const page = rows.slice(0, historyPageSize);
    const summarize = summarizer(all, await actorLabels(tx, page));

    const monthGroups: LearnerHistory["monthGroups"] = [];
    for (const row of page) {
      const summary = summarize(row);
      const month = summary.listedOn.slice(0, 7);
      const group = monthGroups.at(-1);
      if (group && group.month === month) group.attempts.push(summary);
      else monthGroups.push({ month, attempts: [summary] });
    }

    const comparable = new Map<string, ComparablePaper>();
    for (const row of all) {
      if (!isFinished(row)) continue;
      const entry = comparable.get(row.paperId);
      if (entry) entry.submittedCount += 1;
      // `all` is newest first, so the first submission seen per paper is its latest.
      else comparable.set(row.paperId, { paper: paperOf(row), submittedCount: 1, latestSubmittedAt: row.submittedAt.toISOString() });
    }

    return {
      learnerId,
      status,
      counts: {
        all: all.length,
        pendingReview: all.filter((row) => row.status === "SUBMITTED").length,
        unfinished: all.filter((row) => row.status === "IN_PROGRESS").length,
      },
      monthGroups,
      nextCursor: rows.length > historyPageSize ? encodeCursor(page[page.length - 1]) : null,
      comparablePapers: [...comparable.values()],
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Same-paper comparison (FR-32)

function comparisonAttempt(row: AttemptRow & { submittedAt: Date }): ComparisonAttempt {
  const effective = effectiveOf(row);
  return {
    attemptId: row.id,
    attemptNumber: row.attemptNumber,
    paperVersionId: row.paperVersionId,
    mode: row.mode,
    submittedAt: row.submittedAt.toISOString(),
    activeDurationSeconds: row.activeDurationSeconds,
    effectivePoints: effective?.toFixed(2) ?? "0.00",
    maxPoints: row.maxPoints?.toFixed(2) ?? "0.00",
    percent: roundPercent(percentOf(effective, row.maxPoints) ?? 0),
    provisional: row.status === "SUBMITTED",
  };
}

async function questionOutcomes(tx: Prisma.TransactionClient, familyId: string, attemptId: string, paperVersionId: string) {
  const [placements, grades, overrides] = await Promise.all([
    tx.paperQuestion.findMany({
      where: { paperVersionId },
      select: { position: true, questionVersionId: true, questionVersion: { select: { topic: true } } },
    }),
    tx.systemGrade.findMany({ where: { familyId, attemptId }, select: { questionVersionId: true, verdict: true } }),
    tx.gradeOverride.findMany({ where: { familyId, attemptId }, select: { questionVersionId: true, verdict: true } }),
  ]);
  const system = new Map(grades.map((row) => [row.questionVersionId, row.verdict as SystemVerdictValue]));
  const override = new Map(overrides.map((row) => [row.questionVersionId, row.verdict as SystemVerdictValue]));
  return new Map(placements.map((placement) => [placement.questionVersionId, {
    number: placement.position,
    topic: placement.questionVersion.topic,
    verdict: override.get(placement.questionVersionId) ?? system.get(placement.questionVersionId) ?? "BLANK",
  }]));
}

export function getPaperComparison(
  account: VerifiedAccount,
  learnerParam: string,
  params: URLSearchParams,
): Promise<PaperComparison> {
  const learnerId = resourceId(learnerParam);
  const fields: Record<string, string> = {};
  const paperParam = params.get("paperId");
  const earlierParam = params.get("earlierAttemptId");
  const laterParam = params.get("laterAttemptId");
  if (!paperParam) fields.paperId = "REQUIRED";
  if ((earlierParam == null) !== (laterParam == null)) fields.laterAttemptId = "PAIR_REQUIRED";
  if (earlierParam != null && earlierParam === laterParam) fields.laterAttemptId = "SAME_ATTEMPT";
  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  const paperId = resourceId(paperParam);
  const pair = earlierParam != null && laterParam != null ? [resourceId(earlierParam), resourceId(laterParam)] : null;

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    await requireLearner(tx, member.familyId, learnerId);
    const rows = await loadAttempts(tx, member.familyId, learnerId, paperId);
    const submissions = rows.filter(isFinished)
      .sort((a, b) => b.submittedAt.getTime() - a.submittedAt.getTime() || b.attemptNumber - a.attemptNumber);

    let paper: InsightPaper;
    if (submissions.length > 0) {
      paper = paperOf(submissions[0]);
    } else {
      const current = await tx.paper.findFirst({
        where: { id: paperId, currentVersionId: { not: null } },
        select: { id: true, competitionCode: true, currentVersion: { select: { grade: true, year: true, round: true, title: true, number: true } } },
      });
      if (!current?.currentVersion) throw new ApiProblem(404, "NOT_FOUND");
      paper = { paperId: current.id, competitionCode: current.competitionCode, ...current.currentVersion };
    }

    const listed = submissions.map(comparisonAttempt);
    if (submissions.length < requiredSubmissions) {
      return {
        eligible: false,
        learnerId,
        paper,
        submittedCount: submissions.length,
        requiredCount: requiredSubmissions,
        submissions: listed,
      };
    }

    let laterRow = submissions[0];
    let earlierRow = submissions[1];
    if (pair) {
      const chosen = pair.map((id) => submissions.find((row) => row.id === id));
      if (!chosen[0] || !chosen[1]) throw new ApiProblem(404, "NOT_FOUND");
      [earlierRow, laterRow] = [...chosen as (typeof submissions)].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime()
        || a.attemptNumber - b.attemptNumber);
    }

    const [earlierOutcomes, laterOutcomes] = await Promise.all([
      questionOutcomes(tx, member.familyId, earlierRow.id, earlierRow.paperVersionId),
      questionOutcomes(tx, member.familyId, laterRow.id, laterRow.paperVersionId),
    ]);
    const questions: ComparisonQuestion[] = [];
    for (const [questionId, later] of laterOutcomes) {
      const earlier = earlierOutcomes.get(questionId);
      if (!earlier) continue;
      questions.push({ questionId, number: later.number, topic: later.topic, earlier: earlier.verdict, later: later.verdict });
    }
    questions.sort((a, b) => a.number - b.number);

    const earlier = comparisonAttempt(earlierRow);
    const later = comparisonAttempt(laterRow);
    return {
      eligible: true,
      learnerId,
      paper,
      submittedCount: submissions.length,
      requiredCount: requiredSubmissions,
      submissions: listed,
      earlier,
      later,
      percentagePointDifference: later.percent - earlier.percent,
      versionChanged: earlierRow.paperVersionId !== laterRow.paperVersionId,
      sharedQuestionCount: questions.length,
      questions,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Dashboard (FR-30, OQ-12)

function summarize(submissions: (AttemptRow & { submittedAt: Date })[], activeByDay: Map<string, number>,
  answersByDay: Map<string, number>, vocabularyDays: ReadonlySet<string>, start: string, end: string): ScoreSummary {
  const inWindow = submissions.filter((row) => {
    const day = studyDateOf(row.submittedAt);
    return day >= start && day <= end;
  });
  const percents = inWindow.map((row) => percentOf(effectiveOf(row), row.maxPoints)).filter((value): value is number => value != null);
  let activeMs = 0;
  let studyDays = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    activeMs += activeByDay.get(day) ?? 0;
    if ((answersByDay.get(day) ?? 0) > 0 || vocabularyDays.has(day)) studyDays += 1;
  }
  return {
    paperCount: inWindow.length,
    averagePercent: percents.length ? roundPercent(percents.reduce((sum, value) => sum + value, 0) / percents.length) : null,
    activeSeconds: Math.floor(activeMs / 1000),
    studyDays,
  };
}

function calendarLevel(count: number): CalendarDay["level"] {
  if (count >= 10) return 3;
  if (count >= 5) return 2;
  if (count >= 1) return 1;
  return 0;
}

export function getLearnerDashboard(account: VerifiedAccount, learnerParam: string): Promise<LearnerDashboard> {
  const learnerId = resourceId(learnerParam);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const familyId = member.familyId;
    const learner = await requireLearner(tx, familyId, learnerId);
    const now = await databaseNow(tx);
    const today = studyDateOf(now);
    const windowStart = addDays(today, -(windowDays - 1));
    const priorEnd = addDays(windowStart, -1);
    const priorStart = addDays(priorEnd, -(windowDays - 1));
    const calendarStart = addDays(mondayOf(today), -7 * (calendarWeeks - 1));
    const rangeStart = calendarStart < priorStart ? calendarStart : priorStart;

    const all = await loadAttempts(tx, familyId, learnerId);
    const submissions = all.filter(isFinished).sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());

    // Active paper time by study day, including unfinished attempts.
    const activeRows = await tx.$queryRaw<{ day: string; ms: bigint }[]>`
      select d.study_date::text as day, sum(d.active_ms)::bigint as ms
      from imo_private.attempt_activity_days d
      join imo_private.attempts a on a.id = d.attempt_id and a.family_id = d.family_id
      where a.family_id = ${familyId}::uuid and a.learner_id = ${learnerId}::uuid
        and d.study_date >= ${priorStart}::date and d.study_date <= ${today}::date
      group by d.study_date
    `;
    const activeByDay = new Map(activeRows.map((row) => [row.day, Number(row.ms)]));

    // Distinct qualifying questions per study day across paper and retry answers (OQ-09.01).
    const answerRows = await tx.$queryRaw<{ day: string; questions: number }[]>`
      select day::text as day, count(distinct question_version_id)::int as questions
      from (
        select (aa.first_answered_at at time zone 'Asia/Ho_Chi_Minh')::date as day, aa.question_version_id
        from imo_private.attempt_answers aa
        join imo_private.attempts a on a.id = aa.attempt_id and a.family_id = aa.family_id
        where a.family_id = ${familyId}::uuid and a.learner_id = ${learnerId}::uuid
          and aa.first_answered_at is not null
        union all
        select r.study_date as day, r.question_version_id
        from imo_private.retry_responses r
        join imo_private.retry_sessions s on s.id = r.session_id and s.family_id = r.family_id
        where s.family_id = ${familyId}::uuid and s.learner_id = ${learnerId}::uuid
      ) answered
      where day >= ${rangeStart}::date and day <= ${today}::date
      group by day
    `;
    const answersByDay = new Map(answerRows.map((row) => [row.day, row.questions]));

    // A vocabulary card marking also makes a study day, without adding a question (FR-27).
    const vocabularyDays = new Set((await tx.vocabularyStudyDay.findMany({
      where: { familyId, learnerId, studyDate: { gte: studyDateValue(rangeStart), lte: studyDateValue(today) } },
      select: { studyDate: true },
    })).map((row) => studyDateText(row.studyDate)));

    const current = summarize(submissions, activeByDay, answersByDay, vocabularyDays, windowStart, today);
    const prior = summarize(submissions, activeByDay, answersByDay, vocabularyDays, priorStart, priorEnd);

    const windowSubmissions = submissions.filter((row) => studyDateOf(row.submittedAt) >= windowStart);
    const trend: TrendPoint[] = [];
    for (const row of windowSubmissions) {
      const raw = percentOf(effectiveOf(row), row.maxPoints);
      if (raw == null) continue;
      trend.push({
        attemptId: row.id,
        paper: paperOf(row),
        attemptNumber: row.attemptNumber,
        submittedAt: row.submittedAt.toISOString(),
        studyDate: studyDateOf(row.submittedAt),
        percent: roundPercent(raw),
        provisional: row.status === "SUBMITTED",
      });
    }

    // The retake line follows the paper with two or more submissions in the window that was
    // submitted most recently.
    let retakeSeries: RetakeSeries | null = null;
    const byPaper = new Map<string, TrendPoint[]>();
    for (const point of trend) byPaper.set(point.paper.paperId, [...(byPaper.get(point.paper.paperId) ?? []), point]);
    for (const point of [...trend].reverse()) {
      const points = byPaper.get(point.paper.paperId)!;
      if (points.length < requiredSubmissions) continue;
      retakeSeries = {
        paper: point.paper,
        points: points.map(({ attemptId, attemptNumber, studyDate, percent }) => ({ attemptId, attemptNumber, studyDate, percent })),
      };
      break;
    }

    const dailyActivity: LearnerDashboard["dailyActivity"] = [];
    for (let day = windowStart; day <= today; day = addDays(day, 1)) {
      dailyActivity.push({ date: day, activeSeconds: Math.floor((activeByDay.get(day) ?? 0) / 1000) });
    }

    // Each submitted question outcome counts once per tag, with current effective grades.
    const topicRows = await tx.$queryRaw<{ topic: string; total: number; correct: number }[]>`
      select qv.topic, count(*)::int as total,
             count(*) filter (where coalesce(o.verdict::text, g.verdict::text) = 'CORRECT')::int as correct
      from imo_private.system_grades g
      join imo_private.attempts a on a.id = g.attempt_id and a.family_id = g.family_id
      join imo_private.question_versions qv on qv.id = g.question_version_id
      left join imo_private.grade_overrides o
        on o.attempt_id = g.attempt_id and o.question_version_id = g.question_version_id
      where a.family_id = ${familyId}::uuid and a.learner_id = ${learnerId}::uuid
        and a.status <> 'IN_PROGRESS'
        and (a.submitted_at at time zone 'Asia/Ho_Chi_Minh')::date >= ${windowStart}::date
        and btrim(qv.topic) <> ''
      group by qv.topic
    `;
    const topics: TopicPerformance[] = topicRows.map((row) => {
      const rated = row.total >= minimumTopicOutcomes;
      return {
        topic: row.topic,
        correctCount: row.correct,
        totalCount: row.total,
        percent: rated ? roundPercent((row.correct / row.total) * 100) : null,
        rated,
      };
    }).sort((a, b) => {
      if (a.rated !== b.rated) return a.rated ? -1 : 1;
      if (a.rated && b.rated && a.percent !== b.percent) return b.percent! - a.percent!;
      return b.totalCount - a.totalCount || a.topic.localeCompare(b.topic);
    });

    const calendar: CalendarDay[][] = [];
    for (let week = 0; week < calendarWeeks; week++) {
      const days: CalendarDay[] = [];
      for (let weekday = 0; weekday < 7; weekday++) {
        const date = addDays(calendarStart, week * 7 + weekday);
        const questionCount = answersByDay.get(date) ?? 0;
        const vocabularyOnly = questionCount === 0 && vocabularyDays.has(date);
        days.push({ date, questionCount, level: calendarLevel(questionCount), vocabularyOnly, upcoming: date > today });
      }
      calendar.push(days);
    }

    const [trackedCount, graduatedCount, dueCount] = await Promise.all([
      tx.retryItem.count({ where: { familyId, learnerId, status: { in: ["ACTIVE", "GRADUATED"] } } }),
      tx.retryItem.count({ where: { familyId, learnerId, status: "GRADUATED" } }),
      tx.retryItem.count({ where: { familyId, learnerId, status: "ACTIVE", dueAt: { lte: now } } }),
    ]);

    const summarizeRow = summarizer(all, await actorLabels(tx, submissions.slice(-recentAttemptCount)));
    const recentAttempts = [...submissions].reverse().slice(0, recentAttemptCount).map(summarizeRow);

    const recommendations = await buildRecommendations(tx, {
      familyId,
      learnerId,
      grade: learner.grade,
      now,
      topics,
      attemptedPaperIds: new Set(all.map((row) => row.paperId)),
    });
    const revealed = await revealedDeckInTransaction(tx, familyId, learnerId, windowStart);
    if (revealed) {
      recommendations.push({ kind: "VOCABULARY", deckId: revealed.deck.deckId, terms: revealed.terms });
    }

    return {
      learnerId,
      grade: learner.grade,
      today,
      window: { start: windowStart, end: today },
      priorWindow: { start: priorStart, end: priorEnd },
      current,
      prior,
      retry: { trackedCount, graduatedCount, dueCount },
      trend,
      retakeSeries,
      dailyActivity,
      topics,
      minimumTopicOutcomes,
      calendar,
      recentAttempts,
      recommendations,
      hasAttempts: all.length > 0,
      pendingReviewCount: all.filter((row) => row.status === "SUBMITTED").length,
    };
  });
}

/**
 * Rank rated topics by lowest effective accuracy. For a weak topic, suggest its due retry
 * questions first, then an unlocked grade-matched paper with that topic the learner has not
 * attempted. The app computes every target; assignment endpoints recheck eligibility on write.
 */
async function buildRecommendations(tx: Prisma.TransactionClient, scope: {
  familyId: string;
  learnerId: string;
  grade: number;
  now: Date;
  topics: TopicPerformance[];
  attemptedPaperIds: Set<string>;
}): Promise<Recommendation[]> {
  const rated = scope.topics.filter((topic) => topic.rated && topic.percent != null);
  const weak = rated.filter((topic) => topic.percent! < strengthPercent).sort((a, b) => a.percent! - b.percent!);
  const recommendations: Recommendation[] = [];

  const openAssignments = new Set((await tx.paperAssignment.findMany({
    where: { familyId: scope.familyId, learnerId: scope.learnerId, fulfilledAt: null },
    select: { paperId: true },
  })).map((row) => row.paperId));

  for (const topic of weak) {
    if (recommendations.length >= 2) break;
    const due = await tx.retryItem.findMany({
      where: {
        familyId: scope.familyId,
        learnerId: scope.learnerId,
        status: "ACTIVE",
        dueAt: { lte: scope.now },
        questionVersion: { topic: topic.topic },
      },
      orderBy: [{ dueAt: "asc" }, { enteredAt: "asc" }],
      take: maxRetryTargets,
      select: {
        cycle: true,
        manualPriority: true,
        questionVersionId: true,
        sources: { select: { kind: true, attemptId: true, cycle: true, createdAt: true } },
      },
    });
    if (due.length > 0) {
      const targets = due.flatMap((item) => {
        const current = item.sources.filter((source) => source.cycle === item.cycle);
        const pool = current.length > 0 ? current : item.sources;
        const origin = [...pool].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
        return origin ? [{ attemptId: origin.attemptId, questionId: item.questionVersionId }] : [];
      });
      recommendations.push({
        kind: "TOPIC_RETRY",
        topic: topic.topic,
        percent: topic.percent!,
        dueCount: due.length,
        assigned: due.every((item) => item.manualPriority),
        targets,
      });
      continue;
    }

    const papers = await tx.paper.findMany({
      where: {
        locked: false,
        currentVersion: { is: { grade: scope.grade, questions: { some: { questionVersion: { topic: topic.topic } } } } },
      },
      select: {
        id: true,
        competitionCode: true,
        currentVersion: { select: { grade: true, year: true, round: true, title: true, number: true } },
      },
    });
    const candidates = papers
      .filter((paper) => paper.currentVersion && !scope.attemptedPaperIds.has(paper.id))
      .sort((a, b) => {
        const assignedOrder = Number(openAssignments.has(a.id)) - Number(openAssignments.has(b.id));
        if (assignedOrder !== 0) return assignedOrder;
        const av = a.currentVersion!;
        const bv = b.currentVersion!;
        return bv.year - av.year || (av.number ?? 0) - (bv.number ?? 0) || a.id.localeCompare(b.id);
      });
    const paper = candidates[0];
    if (!paper?.currentVersion) continue;
    recommendations.push({
      kind: "TOPIC_PAPER",
      topic: topic.topic,
      percent: topic.percent!,
      paper: { paperId: paper.id, competitionCode: paper.competitionCode, ...paper.currentVersion },
      assigned: openAssignments.has(paper.id),
    });
  }

  const strongest = rated.filter((topic) => topic.percent! >= strengthPercent)
    .sort((a, b) => b.percent! - a.percent! || b.totalCount - a.totalCount)[0];
  if (strongest) recommendations.push({ kind: "TOPIC_STRENGTH", topic: strongest.topic, percent: strongest.percent! });
  return recommendations;
}
