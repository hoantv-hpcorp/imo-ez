export type VocabularyState = "REMEMBERED" | "NEEDS_PRACTICE";

export type LocalizedText = { vi: string; en: string };

export type VocabularyDeckProgress = {
  deckId: string;
  totalCount: number;
  rememberedCount: number;
  /** Cards the learner has marked either way. Zero means the deck is not started. */
  markedCount: number;
};

export type VocabularyDeckSummary = VocabularyDeckProgress & {
  slug: string;
  emoji: string;
  title: LocalizedText;
  sampleTerms: string[];
};

export type VocabularyCardView = {
  cardId: string;
  term: string;
  pronunciation: string;
  meaning: string;
  example: LocalizedText;
  audioMediaId: string | null;
  /** Null until the learner first marks the card. */
  state: VocabularyState | null;
  markedAt: string | null;
};

export type VocabularyDeckView = VocabularyDeckSummary & { cards: VocabularyCardView[] };

export type LearnerVocabulary = {
  learnerId: string;
  decks: VocabularyDeckSummary[];
  deck: VocabularyDeckView | null;
};

export type VocabularyMarkResponse = {
  cardId: string;
  state: VocabularyState;
  markedAt: string;
  deck: VocabularyDeckProgress;
};
