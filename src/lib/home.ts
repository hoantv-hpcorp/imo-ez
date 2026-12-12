import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { resourceId } from "./family-commands";
import type { HomePaper, HomeRecommendation, HomeResume, LearnerGarden, LearnerHome } from "./home-types";
import { listHomeNotesInTransaction } from "./review";
import { addDays, goalOn, mondayOf, weekStreak } from "./reward-rules";
import { loadLearnerRewards } from "./rewards";
import type { VerifiedAccount } from "./supabase";
import { startedDeckInTransaction } from "./vocabulary";

async function requireLearner(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true, grade: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
  return learner;
}

const versionSelect = {
  grade: true,
  year: true,
  round: true,
  title: true,
  number: true,
} satisfies Prisma.PaperVersionSelect;

async function resumeList(tx: Prisma.TransactionClient, familyId: string, learnerId: string): Promise<HomeResume[]> {
  const attempts = await tx.attempt.findMany({
    where: { familyId, learnerId, status: "IN_PROGRESS" },
    orderBy: [{ startedAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      paperId: true,
      mode: true,
      showElapsed: true,
      activeDurationSeconds: true,
      currentQuestionId: true,
      paper: { select: { competitionCode: true } },
      paperVersion: {
        select: {
          ...versionSelect,
          sections: true,
          questions: { orderBy: { position: "asc" }, select: { questionVersionId: true, section: true } },
        },
      },
      answers: { select: { optionId: true, textAnswer: true } },
    },
  });

  return attempts.map((attempt) => {
    const version = attempt.paperVersion;
    // Declared sections keep the order the attempt screen numbers them in.
    const sections = Array.isArray(version.sections)
      ? version.sections.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    for (const question of version.questions) {
      if (!sections.includes(question.section)) sections.push(question.section);
    }
    const current = version.questions.find((question) => question.questionVersionId === attempt.currentQuestionId)
      ?? version.questions[0];
    return {
      attemptId: attempt.id,
      mode: attempt.mode,
      paper: {
        paperId: attempt.paperId,
        competitionCode: attempt.paper.competitionCode,
        grade: version.grade,
        year: version.year,
        round: version.round,
        title: version.title,
        number: version.number,
      },
      answeredCount: attempt.answers.filter((answer) =>
        answer.optionId != null || (answer.textAnswer?.trim().length ?? 0) > 0).length,
      totalCount: version.questions.length,
      section: current && sections.length > 1
        ? { number: sections.indexOf(current.section) + 1, count: sections.length }
        : null,
      elapsedSeconds: attempt.mode === "PRACTICE" && attempt.showElapsed ? attempt.activeDurationSeconds : null,
    };
  });
}

/** Catalog order for suggestions: competition, round, newest year, then paper number. */
async function paperSuggestions(
  tx: Prisma.TransactionClient,
  familyId: string,
  learner: { id: string; grade: number },
): Promise<HomeRecommendation[]> {
  const papers = await tx.paper.findMany({
    where: { locked: false, currentVersion: { is: { grade: learner.grade } } },
    select: {
      id: true,
      competitionCode: true,
      currentVersion: {
        select: { ...versionSelect, durationMinutes: true, _count: { select: { questions: true } } },
      },
    },
  });
  const competitions = await tx.competition.findMany({ select: { code: true, rounds: true } });
  const attempted = await tx.attempt.findMany({
    where: { familyId, learnerId: learner.id },
    select: { paperId: true, status: true },
  });
  const assignments = await tx.paperAssignment.findMany({
    where: { familyId, learnerId: learner.id, fulfilledAt: null },
    orderBy: [{ assignedAt: "asc" }, { id: "asc" }],
    select: { paperId: true },
  });

  const rounds = new Map(competitions.map((row) => [row.code, Array.isArray(row.rounds) ? row.rounds : []]));
  const roundRank = (code: string, round: string | null) => {
    const index = rounds.get(code)?.indexOf(round ?? "") ?? -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  papers.sort((a, b) => {
    const av = a.currentVersion!;
    const bv = b.currentVersion!;
    return Number(b.competitionCode === "TIMO") - Number(a.competitionCode === "TIMO")
      || a.competitionCode.localeCompare(b.competitionCode, "en")
      || roundRank(a.competitionCode, av.round) - roundRank(b.competitionCode, bv.round)
      || bv.year - av.year
      || (av.number ?? Number.MAX_SAFE_INTEGER) - (bv.number ?? Number.MAX_SAFE_INTEGER)
      || a.id.localeCompare(b.id);
  });

  const suggestion = (kind: "ASSIGNED_PAPER" | "NEW_PAPER", paper: (typeof papers)[number]): HomeRecommendation => {
    const { durationMinutes, _count, ...version } = paper.currentVersion!;
    const home: HomePaper = { paperId: paper.id, competitionCode: paper.competitionCode, ...version };
    return { kind, paper: home, questionCount: _count.questions, durationMinutes };
  };

  // An unfinished paper already has its own resume card.
  const open = new Set(attempted.filter((row) => row.status === "IN_PROGRESS").map((row) => row.paperId));
  const started = new Set(attempted.map((row) => row.paperId));
  const paperById = new Map(papers.map((paper) => [paper.id, paper]));

  const suggestions: HomeRecommendation[] = [];
  const assigned = assignments.map((row) => paperById.get(row.paperId)).find((paper) => paper && !open.has(paper.id));
  if (assigned) suggestions.push(suggestion("ASSIGNED_PAPER", assigned));
  const unstarted = papers.find((paper) => !started.has(paper.id) && paper.id !== assigned?.id);
  if (unstarted) suggestions.push(suggestion("NEW_PAPER", unstarted));
  return suggestions;
}

export function getLearnerHome(account: VerifiedAccount, learnerParam: string): Promise<LearnerHome> {
  const learnerId = resourceId(learnerParam);

  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    const learner = await requireLearner(tx, familyId, learnerId);
    const now = await databaseNow(tx);
    const rewards = await loadLearnerRewards(tx, familyId, learnerId, now);
    const today = rewards.today;

    const byDate = new Map(rewards.studyDays.map((day) => [day.date, day]));
    const studyDates = new Set(byDate.keys());
    const monday = mondayOf(today);
    const week = Array.from({ length: 7 }, (_, offset) => {
      const date = addDays(monday, offset);
      return { date, studied: studyDates.has(date) };
    });
    const target = goalOn(rewards.goals, today);
    const count = byDate.get(today)?.questionCount ?? 0;

    const dueCount = await tx.retryItem.count({
      where: { familyId, learnerId, status: "ACTIVE", dueAt: { lte: now } },
    });
    const papers = await paperSuggestions(tx, familyId, learner);
    const deck = await startedDeckInTransaction(tx, familyId, learnerId);
    // Due retry, then assigned paper, then started vocabulary deck, then unstarted paper (OQ-09).
    const recommendations: HomeRecommendation[] = [
      ...(dueCount > 0 ? [{ kind: "RETRY" as const, dueCount }] : []),
      ...papers.filter((item) => item.kind === "ASSIGNED_PAPER"),
      ...(deck ? [{ kind: "VOCABULARY" as const, deck }] : []),
      ...papers.filter((item) => item.kind === "NEW_PAPER"),
    ];

    return {
      learnerId,
      grade: learner.grade,
      today,
      hour: Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Ho_Chi_Minh" })
        .format(now)),
      goal: { target, count, met: count >= target },
      week,
      studyDays: week.filter((day) => day.studied).length,
      streakWeeks: weekStreak(studyDates, today),
      stars: rewards.stars,
      recommendations,
      resume: await resumeList(tx, familyId, learnerId),
      notes: await listHomeNotesInTransaction(tx, familyId, learnerId),
    };
  });
}

export function getLearnerGarden(account: VerifiedAccount, learnerParam: string): Promise<LearnerGarden> {
  const learnerId = resourceId(learnerParam);

  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    await requireLearner(tx, familyId, learnerId);
    const rewards = await loadLearnerRewards(tx, familyId, learnerId, await databaseNow(tx));
    return {
      learnerId,
      stars: rewards.stars,
      flowers: rewards.flowers,
      butterflies: rewards.butterflies,
      badges: rewards.badges.map(({ code, earnedAt, progress }) => ({
        code,
        earnedAt: earnedAt?.toISOString() ?? null,
        progress,
      })),
    };
  });
}
