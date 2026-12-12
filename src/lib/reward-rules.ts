// Goal, streak and award rules (FR-26, FR-27, FR-29, OQ-09). Pure functions over retained
// activity, so every total rebuilds itself after history deletion.

import { defaultDailyGoal } from "./settings-types";
import { studyDateOf } from "./study-day";

export const weeklyStudyDays = 5;
const studyRun = 5;
const graduationsForBadge = 10;
const rainbowTopics = 5;
const rainbowOutcomes = 5;
const rainbowPercent = 80;
/** The dashboard window, in study days (OQ-12). */
const rainbowWindowDays = 30;
const shapesTopic = "COUNTING_SHAPES";
const nationalRounds: readonly string[] = ["HEAT", "NATIONAL"];
const dayMs = 24 * 60 * 60 * 1000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * dayMs).toISOString().slice(0, 10);
}

export function mondayOf(date: string): string {
  const weekday = (new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

/** One study day with at least one qualifying activity. */
export type StudyDay = {
  date: string;
  /** Distinct question versions answered in papers and retry that day. */
  questionCount: number;
  firstActivityAt: Date;
};

/** A goal setting applies from its study date until a later one replaces it. */
export type DatedGoal = { effectiveDate: string; dailyGoal: number };

/** `goals` must be ordered by effective date, oldest first. */
export function goalOn(goals: readonly DatedGoal[], date: string): number {
  let goal = defaultDailyGoal;
  for (const row of goals) {
    if (row.effectiveDate > date) break;
    goal = row.dailyGoal;
  }
  return goal;
}

/** One flower for each study day that reached the goal in force on that day. */
export function countFlowers(days: readonly StudyDay[], goals: readonly DatedGoal[]): number {
  return days.filter((day) => day.questionCount >= goalOn(goals, day.date)).length;
}

/**
 * Consecutive Monday–Sunday weeks with at least five study days. The current week joins the streak
 * on its fifth study day and does not break it before it ends.
 */
export function weekStreak(studyDates: ReadonlySet<string>, today: string): number {
  const daysIn = (monday: string) => {
    let count = 0;
    for (let offset = 0; offset < 7; offset++) if (studyDates.has(addDays(monday, offset))) count += 1;
    return count;
  };
  const currentWeek = mondayOf(today);
  let streak = daysIn(currentWeek) >= weeklyStudyDays ? 1 : 0;
  for (let week = addDays(currentWeek, -7); daysIn(week) >= weeklyStudyDays; week = addDays(week, -7)) streak += 1;
  return streak;
}

/** Paper stars one submission reaches: submitted, 80% and 100% of the available points. */
export function computeAttemptStars(systemPointsCents: bigint, maxPointsCents: bigint): 1 | 2 | 3 {
  if (maxPointsCents > 0n) {
    if (systemPointsCents >= maxPointsCents) return 3;
    if (systemPointsCents * 100n >= maxPointsCents * 80n) return 2;
  }
  return 1;
}

/** A submitted attempt with its original system grades summed by topic. */
export type SubmittedAttempt = {
  attemptId: string;
  paperId: string;
  submittedAt: Date;
  mock: boolean;
  beforeDeadline: boolean;
  round: string | null;
  /** 1–3 paper stars this attempt reaches on its own. */
  starTier: number;
  topics: { topic: string; total: number; correct: number; blank: number }[];
};

/** Each learner, paper and tier counts once, so a paper is worth its best tier. */
export function countPaperStars(submissions: readonly SubmittedAttempt[]): number {
  const best = new Map<string, number>();
  for (const row of submissions) best.set(row.paperId, Math.max(best.get(row.paperId) ?? 0, row.starTier));
  return [...best.values()].reduce((sum, tier) => sum + tier, 0);
}

export const badgeCodes = [
  "SHARP_EYES",
  "FIRST_PAPER",
  "FIVE_DAYS",
  "NEVER_GIVE_UP",
  "WORD_MASTER",
  "CALM",
  "CLIMBER",
  "RAINBOW",
] as const;
export type BadgeCode = (typeof badgeCodes)[number];

export type Badge = {
  code: BadgeCode;
  earnedAt: Date | null;
  /** The submission that first met the criterion, for submission badges. */
  attemptId: string | null;
  /** Counted progress for criteria that accumulate. */
  progress: { current: number; target: number } | null;
};

/** Topics at or above the rainbow accuracy among the given submissions. */
function rainbowCount(submissions: readonly SubmittedAttempt[]): number {
  const totals = new Map<string, { total: number; correct: number }>();
  for (const submission of submissions) {
    for (const row of submission.topics) {
      if (!row.topic.trim()) continue;
      const entry = totals.get(row.topic) ?? { total: 0, correct: 0 };
      entry.total += row.total;
      entry.correct += row.correct;
      totals.set(row.topic, entry);
    }
  }
  return [...totals.values()]
    .filter((entry) => entry.total >= rainbowOutcomes && entry.correct * 100 >= entry.total * rainbowPercent)
    .length;
}

/**
 * Evaluate the eight badges. `submissions`, `studyDays` and `graduations` must be ordered oldest
 * first. `wordMaster` is null while the Days & Months deck is not published.
 */
export function evaluateBadges(input: {
  submissions: readonly SubmittedAttempt[];
  studyDays: readonly StudyDay[];
  graduations: readonly Date[];
  wordMaster: { current: number; target: number; earnedAt: Date | null } | null;
  today: string;
}): Badge[] {
  const { submissions, studyDays, graduations, wordMaster, today } = input;

  const bySubmission = (code: BadgeCode, match: (row: SubmittedAttempt) => boolean): Badge => {
    const row = submissions.find(match);
    return { code, earnedAt: row?.submittedAt ?? null, attemptId: row?.attemptId ?? null, progress: null };
  };

  let run = 0;
  let longest = 0;
  let fifthDayAt: Date | null = null;
  let previous: string | null = null;
  for (const day of studyDays) {
    run = previous !== null && addDays(previous, 1) === day.date ? run + 1 : 1;
    previous = day.date;
    longest = Math.max(longest, run);
    if (run === studyRun) fifthDayAt ??= day.firstActivityAt;
  }
  // Until earned, progress follows the run that can still grow: it must reach yesterday or today.
  const openRun = previous !== null && previous >= addDays(today, -1) ? run : 0;

  let rainbowAt: SubmittedAttempt | null = null;
  let rainbowBest = 0;
  for (let index = 0; index < submissions.length && !rainbowAt; index++) {
    const start = addDays(studyDateOf(submissions[index].submittedAt), -(rainbowWindowDays - 1));
    const window = submissions.slice(0, index + 1).filter((row) => studyDateOf(row.submittedAt) >= start);
    if (rainbowCount(window) >= rainbowTopics) rainbowAt = submissions[index];
  }
  if (!rainbowAt) {
    const start = addDays(today, -(rainbowWindowDays - 1));
    rainbowBest = rainbowCount(submissions.filter((row) => studyDateOf(row.submittedAt) >= start));
  }

  return [
    bySubmission("SHARP_EYES", (row) => {
      const shapes = row.topics.find((topic) => topic.topic === shapesTopic);
      return Boolean(shapes && shapes.total > 0 && shapes.correct === shapes.total);
    }),
    bySubmission("FIRST_PAPER", () => true),
    {
      code: "FIVE_DAYS",
      earnedAt: fifthDayAt,
      attemptId: null,
      progress: { current: fifthDayAt ? studyRun : Math.min(Math.max(openRun, 0), studyRun), target: studyRun },
    },
    {
      code: "NEVER_GIVE_UP",
      earnedAt: graduations[graduationsForBadge - 1] ?? null,
      attemptId: null,
      progress: { current: Math.min(graduations.length, graduationsForBadge), target: graduationsForBadge },
    },
    {
      code: "WORD_MASTER",
      earnedAt: wordMaster?.earnedAt ?? null,
      attemptId: null,
      progress: wordMaster && { current: wordMaster.current, target: wordMaster.target },
    },
    bySubmission("CALM", (row) => row.mock && row.beforeDeadline
      && row.topics.length > 0 && row.topics.every((topic) => topic.blank === 0)),
    bySubmission("CLIMBER", (row) => row.round != null && nationalRounds.includes(row.round)),
    {
      code: "RAINBOW",
      earnedAt: rainbowAt?.submittedAt ?? null,
      attemptId: rainbowAt?.attemptId ?? null,
      progress: { current: rainbowAt ? rainbowTopics : Math.min(rainbowBest, rainbowTopics), target: rainbowTopics },
    },
  ];
}
