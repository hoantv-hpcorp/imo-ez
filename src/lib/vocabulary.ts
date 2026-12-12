import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow, isRecord, parseSupport } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { familyCommand, resourceId } from "./family-commands";
import { studyDateOf, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";
import type {
  LearnerVocabulary,
  VocabularyDeckSummary,
  VocabularyMarkResponse,
  VocabularyState,
} from "./vocabulary-types";

/** The deck behind the **Thuộc từ** badge (FR-29). */
const badgeDeckSlug = "days-and-months";
const sampleTermCount = 2;

async function requireLearner(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
}

/** Every published deck with its live cards and this learner's markings. */
async function loadDecks(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const decks = await tx.vocabularyDeck.findMany({
    orderBy: [{ position: "asc" }, { slug: "asc" }],
    select: {
      id: true,
      slug: true,
      emoji: true,
      titleVi: true,
      titleEn: true,
      cards: {
        where: { retiredAt: null },
        orderBy: [{ position: "asc" }, { sourceId: "asc" }],
        select: {
          id: true,
          term: true,
          pronunciation: true,
          meaningVi: true,
          exampleEn: true,
          exampleVi: true,
          audioAssetId: true,
          progress: {
            where: { familyId, learnerId },
            select: { state: true, markedAt: true, firstRememberedAt: true },
          },
        },
      },
    },
  });
  return decks.filter((deck) => deck.cards.length > 0);
}

type DeckRow = Awaited<ReturnType<typeof loadDecks>>[number];

function progressOf(deck: DeckRow) {
  const marks = deck.cards.flatMap((card) => card.progress);
  return {
    deckId: deck.id,
    totalCount: deck.cards.length,
    rememberedCount: marks.filter((mark) => mark.state === "REMEMBERED").length,
    markedCount: marks.length,
  };
}

function summaryOf(deck: DeckRow): VocabularyDeckSummary {
  return {
    ...progressOf(deck),
    slug: deck.slug,
    emoji: deck.emoji,
    title: { vi: deck.titleVi, en: deck.titleEn },
    sampleTerms: deck.cards.slice(0, sampleTermCount).map((card) => card.term),
  };
}

/** The started deck marked most recently that still has cards to remember. */
function resumableDeck(decks: DeckRow[]): DeckRow | null {
  const lastMarked = (deck: DeckRow) =>
    Math.max(0, ...deck.cards.flatMap((card) => card.progress.map((mark) => mark.markedAt.getTime())));
  return decks
    .filter((deck) => {
      const progress = progressOf(deck);
      return progress.markedCount > 0 && progress.rememberedCount < progress.totalCount;
    })
    .sort((a, b) => lastMarked(b) - lastMarked(a))[0] ?? null;
}

export async function startedDeckInTransaction(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const deck = resumableDeck(await loadDecks(tx, familyId, learnerId));
  return deck ? summaryOf(deck) : null;
}

const suggestedTermCount = 2;

/** A reviewed term as a whole word or phrase, allowing its plain plural. */
function termPattern(term: string) {
  const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:es|s)?(?![\\p{L}\\p{N}])`, "iu");
}

/**
 * The deck whose terms, not yet remembered, appear most in the questions the child opened VI on
 * since `since` (OQ-09). Returns up to two of those terms, or `null` when no reveal matches.
 */
export async function revealedDeckInTransaction(
  tx: Prisma.TransactionClient,
  familyId: string,
  learnerId: string,
  since: string,
) {
  const views = await tx.translationView.findMany({
    where: { familyId, learnerId, studyDate: { gte: studyDateValue(since) } },
    select: { questionVersionId: true, questionVersion: { select: { content: true } } },
  });
  if (!views.length) return null;

  const texts = [...new Map(views.map((view) => {
    const content = isRecord(view.questionVersion.content) ? view.questionVersion.content : {};
    const support = parseSupport(content.support);
    const words = support?.type === "vocabulary" ? support.items.map((item) => item.en) : [];
    const text = [content.originalText, ...words].filter((part) => typeof part === "string").join("\n");
    return [view.questionVersionId, text];
  })).values()];

  const matches = (await loadDecks(tx, familyId, learnerId)).map((deck) => {
    const terms = deck.cards
      .filter((card) => card.progress[0]?.state !== "REMEMBERED")
      .map((card) => {
        const pattern = termPattern(card.term);
        return { term: card.term, hits: texts.filter((text) => pattern.test(text)).length };
      })
      .filter((card) => card.hits > 0)
      .sort((a, b) => b.hits - a.hits);
    return { deck, terms, hits: terms.reduce((total, card) => total + card.hits, 0) };
  });
  // Decks arrive in publication order, so a tie keeps the earlier deck.
  const best = matches.filter((match) => match.hits > 0).sort((a, b) => b.hits - a.hits)[0];
  return best
    ? { deck: summaryOf(best.deck), terms: best.terms.slice(0, suggestedTermCount).map((card) => card.term) }
    : null;
}

/** Progress toward **Thuộc từ**: every card of the deck has been marked remembered at least once. */
export async function wordMasterProgress(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const deck = (await loadDecks(tx, familyId, learnerId)).find((row) => row.slug === badgeDeckSlug);
  if (!deck) return null;
  const remembered = deck.cards.flatMap((card) => card.progress.flatMap((mark) => mark.firstRememberedAt ?? []));
  return {
    current: remembered.length,
    target: deck.cards.length,
    earnedAt: remembered.length === deck.cards.length
      ? new Date(Math.max(...remembered.map((at) => at.getTime())))
      : null,
  };
}

/**
 * Deck summaries and, when asked for, one deck with its cards. `openDefault` also opens the deck to
 * resume, or the first one, for the Vocabulary page.
 */
export function getLearnerVocabulary(
  account: VerifiedAccount,
  learnerParam: string,
  deckParam: string | null,
  { openDefault = false } = {},
): Promise<LearnerVocabulary> {
  const learnerId = resourceId(learnerParam);
  const deckId = deckParam === null ? null : resourceId(deckParam);

  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    await requireLearner(tx, familyId, learnerId);
    const decks = await loadDecks(tx, familyId, learnerId);
    let selected = deckId === null ? null : decks.find((deck) => deck.id === deckId);
    if (selected === undefined) {
      if (!openDefault) throw new ApiProblem(404, "NOT_FOUND");
      selected = null;
    }
    if (!selected && openDefault) selected = resumableDeck(decks) ?? decks[0] ?? null;

    return {
      learnerId,
      decks: decks.map(summaryOf),
      deck: selected ? {
        ...summaryOf(selected),
        cards: selected.cards.map((card) => ({
          cardId: card.id,
          term: card.term,
          pronunciation: card.pronunciation,
          meaning: card.meaningVi,
          example: { en: card.exampleEn, vi: card.exampleVi },
          audioMediaId: card.audioAssetId,
          state: card.progress[0]?.state ?? null,
          markedAt: card.progress[0]?.markedAt.toISOString() ?? null,
        })),
      } : null,
    };
  });
}

function stateOf(value: unknown): VocabularyState {
  if (value !== "REMEMBERED" && value !== "NEEDS_PRACTICE") {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { state: "INVALID_STATE" } });
  }
  return value;
}

/** Save the latest marking for a card. Marking either way makes today a study day (OQ-09). */
export function markVocabularyCard(
  account: VerifiedAccount,
  learnerParam: string,
  cardParam: string,
  input: Record<string, unknown>,
  key: string,
) {
  const learnerId = resourceId(learnerParam);
  const cardId = resourceId(cardParam);
  const state = stateOf(input.state);

  return familyCommand<VocabularyMarkResponse>(
    account,
    { action: "MARK_VOCABULARY", key, input: { learnerId, cardId, state } },
    async (tx, { familyId }) => {
      await requireLearner(tx, familyId, learnerId);
      const card = await tx.vocabularyCard.findFirst({ where: { id: cardId, retiredAt: null }, select: { deckId: true } });
      if (!card) throw new ApiProblem(404, "NOT_FOUND");

      const markedAt = await databaseNow(tx);
      const firstRememberedAt = state === "REMEMBERED" ? markedAt : null;
      await tx.$executeRaw`
        insert into imo_private.vocabulary_progress
          (learner_id, card_id, family_id, state, marked_at, first_remembered_at)
        values (${learnerId}::uuid, ${cardId}::uuid, ${familyId}::uuid, ${state}::imo_private.vocabulary_state,
          ${markedAt}, ${firstRememberedAt}::timestamptz)
        on conflict (learner_id, card_id) do update set state = excluded.state, marked_at = excluded.marked_at,
          first_remembered_at = coalesce(vocabulary_progress.first_remembered_at, excluded.first_remembered_at)
      `;
      await tx.vocabularyStudyDay.createMany({
        data: [{ learnerId, familyId, studyDate: studyDateValue(studyDateOf(markedAt)), firstMarkedAt: markedAt }],
        skipDuplicates: true,
      });

      const deck = (await loadDecks(tx, familyId, learnerId)).find((row) => row.id === card.deckId)!;
      return { cardId, state, markedAt: markedAt.toISOString(), deck: progressOf(deck) };
    },
  );
}
