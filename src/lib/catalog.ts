import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { resourceId } from "./family-commands";
import {
  formatPaperTitle,
  timedModesEnabled,
  roundLabel,
  type CatalogGroup,
  type CatalogPaperCard,
  type CompletionFilter,
  type LearnerCatalog,
} from "./paper-types";
import type { VerifiedAccount } from "./supabase";

type CatalogFilters = {
  query: string;
  source: string | null;
  year: number | null;
  completion: CompletionFilter;
};

const completionValues: readonly CompletionFilter[] = ["ALL", "UNSUBMITTED", "SUBMITTED"];

export function parseCatalogFilters(params: URLSearchParams): CatalogFilters {
  const fields: Record<string, string> = {};
  const rawQuery = params.get("query") ?? "";
  if (rawQuery.includes("\0") || [...rawQuery.trim()].length > 120) {
    fields.query = "INVALID_QUERY";
  }
  const query = rawQuery.trim().normalize("NFC").toLocaleLowerCase("vi");

  const rawSource = params.get("source")?.trim() ?? "";
  let source: string | null = null;
  if (rawSource) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(rawSource)) fields.source = "INVALID_SOURCE";
    else source = rawSource.toUpperCase();
  }

  const rawYear = params.get("year")?.trim() ?? "";
  let year: number | null = null;
  if (rawYear) {
    if (!/^\d{4}$/.test(rawYear)) fields.year = "INVALID_YEAR";
    else {
      const parsed = Number(rawYear);
      if (parsed < 1900 || parsed > 9999) fields.year = "INVALID_YEAR";
      else year = parsed;
    }
  }

  const rawCompletion = params.get("completion")?.trim() ?? "";
  let completion: CompletionFilter = "ALL";
  if (rawCompletion) {
    const upper = rawCompletion.toUpperCase() as CompletionFilter;
    if (!completionValues.includes(upper)) fields.completion = "INVALID_COMPLETION";
    else completion = upper;
  }

  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  return { query, source, year, completion };
}

function toCents(decimal: Prisma.Decimal | string): bigint {
  const text = typeof decimal === "string" ? decimal : decimal.toFixed(2);
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0").slice(0, 2));
}

function centsToString(cents: bigint): string {
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, "0");
  return `${whole.toString()}.${fraction}`;
}

function parseCompetitionRounds(rounds: Prisma.JsonValue): string[] {
  if (!Array.isArray(rounds)) return [];
  return rounds.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function searchablePaperText(card: {
  competitionCode: string;
  sourceId: string;
  grade: number;
  year: number;
  round: string | null;
  title: string | null;
  number: number | null;
}): string {
  const padded = card.number != null ? String(card.number).padStart(2, "0") : "";
  return [
    card.title ?? "",
    formatPaperTitle(card, "vi"),
    formatPaperTitle(card, "en"),
    roundLabel(card.round, "vi", false),
    roundLabel(card.round, "en", false),
    card.round ?? "",
    card.competitionCode,
    card.sourceId,
    String(card.year),
    padded ? `đề ${padded} paper ${padded}` : "",
  ]
    .join(" ")
    .normalize("NFC")
    .toLocaleLowerCase("vi");
}

export function getLearnerCatalog(account: VerifiedAccount, learnerParam: string, params: URLSearchParams): Promise<LearnerCatalog> {
  const learnerId = resourceId(learnerParam);
  const filters = parseCatalogFilters(params);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const learner = await tx.learner.findFirst({
      where: { id: learnerId, familyId: member.familyId },
      select: { id: true, grade: true },
    });
    if (!learner) throw new ApiProblem(404, "NOT_FOUND");

    const competitions = await tx.competition.findMany({
      select: { code: true, rounds: true },
    });
    competitions.sort((a, b) => {
      if (a.code === "TIMO" && b.code !== "TIMO") return -1;
      if (b.code === "TIMO" && a.code !== "TIMO") return 1;
      return a.code.localeCompare(b.code, "en");
    });
    const competitionRounds = new Map<string, string[]>();
    const orderedRoundKeys: string[] = [];
    for (const comp of competitions) {
      const known = parseCompetitionRounds(comp.rounds);
      competitionRounds.set(comp.code, known);
      for (const round of known) {
        if (!orderedRoundKeys.includes(round)) orderedRoundKeys.push(round);
      }
    }

    const papers = await tx.paper.findMany({
      where: {
        currentVersion: { is: { grade: learner.grade } },
      },
      select: {
        id: true,
        competitionCode: true,
        sourceId: true,
        locked: true,
        currentVersion: {
          select: {
            id: true,
            grade: true,
            year: true,
            round: true,
            title: true,
            number: true,
            durationMinutes: true,
            _count: { select: { questions: true } },
          },
        },
      },
    });

    if (papers.length === 0) {
      return {
        learnerId: learner.id,
        grade: learner.grade,
        totalPapers: 0,
        submittedPapers: 0,
        sources: [],
        years: [],
        groups: [],
        emptyReason: "NO_GRADE_PAPERS",
      };
    }

    const paperIds = papers.map((paper) => paper.id);
    const attempts = await tx.attempt.findMany({
      where: {
        familyId: member.familyId,
        learnerId: learner.id,
        paperId: { in: paperIds },
      },
      select: {
        id: true,
        paperId: true,
        mode: true,
        status: true,
        systemPoints: true,
        effectivePoints: true,
        maxPoints: true,
        answers: {
          select: {
            optionId: true,
            textAnswer: true,
          },
        },
      },
    });

    const openAssignments = await tx.paperAssignment.findMany({
      where: {
        familyId: member.familyId,
        learnerId: learner.id,
        paperId: { in: paperIds },
        fulfilledAt: null,
      },
      select: { paperId: true },
    });
    const assignedPaperIds = new Set(openAssignments.map((row) => row.paperId));

    const attemptsByPaper = new Map<string, typeof attempts>();
    for (const attempt of attempts) {
      const list = attemptsByPaper.get(attempt.paperId);
      if (list) list.push(attempt);
      else attemptsByPaper.set(attempt.paperId, [attempt]);
    }

    const sourceSet = new Set<string>();
    const yearSet = new Set<number>();
    let submittedPapers = 0;

    const allCards: (CatalogPaperCard & { searchKey: string })[] = [];
    for (const paper of papers) {
      const version = paper.currentVersion;
      if (!version) continue;

      sourceSet.add(paper.competitionCode);
      yearSet.add(version.year);

      const knownRounds = competitionRounds.get(paper.competitionCode) ?? [];
      const effectiveRound = version.round && knownRounds.includes(version.round) ? version.round : null;
      const paperAttempts = attemptsByPaper.get(paper.id) ?? [];

      let submittedCount = 0;
      let bestCents: bigint | null = null;
      let bestMaxCents: bigint | null = null;
      let starTiers: 0 | 1 | 2 | 3 = 0;
      let openAttempt: CatalogPaperCard["openAttempt"] = null;

      for (const attempt of paperAttempts) {
        if (attempt.status === "IN_PROGRESS") {
          const answeredCount = attempt.answers.filter(
            (ans) => ans.optionId != null || (ans.textAnswer != null && ans.textAnswer.trim().length > 0),
          ).length;
          openAttempt = { attemptId: attempt.id, mode: attempt.mode, answeredCount };
          continue;
        }

        submittedCount += 1;
        if (starTiers < 1) starTiers = 1;
        if (attempt.systemPoints != null && attempt.maxPoints != null) {
          const sys = toCents(attempt.systemPoints);
          const max = toCents(attempt.maxPoints);
          if (max > 0n) {
            if (sys >= max) starTiers = 3;
            else if (sys * 100n >= max * 80n && starTiers < 2) starTiers = 2;
          }
          const effective = toCents(attempt.effectivePoints ?? attempt.systemPoints);
          if (bestCents === null || effective > bestCents) {
            bestCents = effective;
            bestMaxCents = max;
          }
        }
      }

      if (submittedCount > 0) submittedPapers += 1;
      const completion = submittedCount > 0 ? "SUBMITTED" : "UNSUBMITTED";
      const availableModes = paper.locked
        ? []
        : timedModesEnabled && version.durationMinutes != null
          ? (["PRACTICE", "MOCK"] as const)
          : (["PRACTICE"] as const);

      const card: CatalogPaperCard = {
        paperId: paper.id,
        paperVersionId: version.id,
        competitionCode: paper.competitionCode,
        sourceId: paper.sourceId,
        grade: version.grade,
        year: version.year,
        round: effectiveRound,
        title: version.title,
        number: version.number,
        durationMinutes: version.durationMinutes,
        questionCount: version._count.questions,
        availableModes: [...availableModes],
        locked: paper.locked,
        assigned: assignedPaperIds.has(paper.id),
        completion,
        submittedCount,
        bestScore: bestCents !== null ? centsToString(bestCents) : null,
        maxPoints: bestMaxCents !== null ? centsToString(bestMaxCents) : null,
        starTiers,
        openAttemptId: openAttempt?.attemptId ?? null,
        openAttempt,
      };
      allCards.push({ ...card, searchKey: searchablePaperText(card) });
    }

    const sources = competitions
      .map((comp) => comp.code)
      .filter((code) => sourceSet.has(code))
      .concat([...sourceSet].filter((code) => !competitions.some((comp) => comp.code === code)).sort());
    const years = [...yearSet].sort((a, b) => b - a);

    const matched = allCards.filter((card) => {
      if (filters.source && card.competitionCode !== filters.source) return false;
      if (filters.year !== null && card.year !== filters.year) return false;
      if (filters.completion !== "ALL" && card.completion !== filters.completion) return false;
      if (filters.query && !card.searchKey.includes(filters.query)) return false;
      return true;
    });

    if (matched.length === 0) {
      return {
        learnerId: learner.id,
        grade: learner.grade,
        totalPapers: allCards.length,
        submittedPapers,
        sources,
        years,
        groups: [],
        emptyReason: "NO_FILTER_MATCH",
      };
    }

    const roundOrder: (string | null)[] = [...orderedRoundKeys, null];
    const grouped = new Map<string | null, CatalogPaperCard[]>();
    for (const item of matched) {
      const { searchKey: _ignored, ...card } = item;
      void _ignored;
      const key = roundOrder.includes(card.round) ? card.round : null;
      const list = grouped.get(key);
      if (list) list.push(card);
      else grouped.set(key, [card]);
    }

    const groups: CatalogGroup[] = [];
    for (const roundKey of roundOrder) {
      const list = grouped.get(roundKey);
      if (!list || list.length === 0) continue;
      list.sort((a, b) => {
        if (b.year !== a.year) return b.year - a.year;
        const numA = a.number ?? Number.MAX_SAFE_INTEGER;
        const numB = b.number ?? Number.MAX_SAFE_INTEGER;
        if (numA !== numB) return numA - numB;
        const compDiff = a.competitionCode.localeCompare(b.competitionCode, "en");
        if (compDiff !== 0) return compDiff;
        return (a.title ?? a.sourceId).localeCompare(b.title ?? b.sourceId, "vi");
      });
      groups.push({ round: roundKey, papers: list });
    }

    return {
      learnerId: learner.id,
      grade: learner.grade,
      totalPapers: allCards.length,
      submittedPapers,
      sources,
      years,
      groups,
      emptyReason: null,
    };
  });
}
