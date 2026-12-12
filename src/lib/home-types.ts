import type { AttemptModeValue, HomeNote } from "./paper-types";
import type { BadgeCode } from "./reward-rules";
import type { VocabularyDeckSummary } from "./vocabulary-types";

export type HomePaper = {
  paperId: string;
  competitionCode: string;
  grade: number;
  year: number;
  round: string | null;
  title: string | null;
  number: number | null;
};

export type HomeResume = {
  attemptId: string;
  mode: AttemptModeValue;
  paper: HomePaper;
  answeredCount: number;
  totalCount: number;
  /** Section of the last saved question. Null when the paper has a single section. */
  section: { number: number; count: number } | null;
  /** Recorded Practice time, only when the child turned the clock on. */
  elapsedSeconds: number | null;
};

export type HomeRecommendation =
  | { kind: "RETRY"; dueCount: number }
  | { kind: "VOCABULARY"; deck: VocabularyDeckSummary; revealedTerms: string[] }
  | { kind: "ASSIGNED_PAPER" | "NEW_PAPER"; paper: HomePaper; questionCount: number; durationMinutes: number | null };

export type WeekDay = { date: string; studied: boolean };

export type LearnerHome = {
  learnerId: string;
  grade: number;
  /** Current study date and hour in `Asia/Ho_Chi_Minh`, for the greeting and week strip. */
  today: string;
  hour: number;
  goal: { target: number; count: number; met: boolean };
  /** Monday to Sunday of the current study week. */
  week: WeekDay[];
  studyDays: number;
  streakWeeks: number;
  stars: number;
  /** Highest priority first, at most one of each kind. */
  recommendations: HomeRecommendation[];
  resume: HomeResume[];
  notes: HomeNote[];
};

export type GardenBadge = {
  code: BadgeCode;
  earnedAt: string | null;
  progress: { current: number; target: number } | null;
};

export type LearnerGarden = {
  learnerId: string;
  stars: number;
  flowers: number;
  butterflies: number;
  badges: GardenBadge[];
};
