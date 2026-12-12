import type { Locale } from "./messages";
import type { BadgeCode } from "./reward-rules";

/**
 * Mock Exam, the Practice elapsed-time display and foreground activity timers are enabled in P6.
 */
export const timedModesEnabled = true;

export type CompletionFilter = "ALL" | "UNSUBMITTED" | "SUBMITTED";
export type AttemptModeValue = "PRACTICE" | "MOCK";
export type AttemptStatusValue = "IN_PROGRESS" | "SUBMITTED" | "REVIEWED";

export type CatalogOpenAttempt = {
  attemptId: string;
  mode: AttemptModeValue;
  answeredCount: number;
};

export type CatalogPaperCard = {
  paperId: string;
  paperVersionId: string;
  competitionCode: string;
  sourceId: string;
  grade: number;
  year: number;
  round: string | null;
  title: string | null;
  number: number | null;
  durationMinutes: number | null;
  questionCount: number;
  availableModes: AttemptModeValue[];
  locked: boolean;
  assigned: boolean;
  completion: "UNSUBMITTED" | "SUBMITTED";
  submittedCount: number;
  bestScore: string | null;
  maxPoints: string | null;
  starTiers: 0 | 1 | 2 | 3;
  openAttemptId: string | null;
  openAttempt: CatalogOpenAttempt | null;
};

export type CatalogGroup = {
  round: string | null;
  papers: CatalogPaperCard[];
};

export type LearnerCatalog = {
  learnerId: string;
  grade: number;
  totalPapers: number;
  submittedPapers: number;
  sources: string[];
  years: number[];
  groups: CatalogGroup[];
  emptyReason: "NO_GRADE_PAPERS" | "NO_FILTER_MATCH" | null;
};

export type AttemptAnswerValue = null | { optionId: string } | { text: string };

export type AttemptMediaRef = {
  mediaId: string;
  width: number | null;
  height: number | null;
  altText: string | null;
  essential: boolean;
};

export type AttemptFigure = AttemptMediaRef & {
  purpose: "FIGURE" | "QUESTION_SNAPSHOT";
  position: number;
};

export type AttemptChoiceOption = {
  id: string;
  text: string | null;
  media: AttemptMediaRef | null;
};

export type AttemptHintStep = {
  step: number;
  text: string;
  language: "vi" | "en";
  audioMediaId: string | null;
};

export type AttemptGlossaryItem = {
  en: string;
  vi: string;
};

export type AttemptQuestion = {
  questionId: string;
  number: number;
  section: string;
  sectionNumber: number;
  type: "CHOICE" | "TEXT";
  points: string;
  originalText: string;
  translation?: string | null;
  glossary?: AttemptGlossaryItem[];
  hints?: AttemptHintStep[];
  figures: AttemptFigure[];
  options: AttemptChoiceOption[];
  answer: AttemptAnswerValue;
  answered: boolean;
  flagged: boolean;
};

export type AttemptSection = {
  sectionNumber: number;
  code: string;
  questionIds: string[];
  answeredCount: number;
  totalCount: number;
};

export type AttemptPaperSummary = {
  competitionCode: string;
  grade: number;
  year: number;
  round: string | null;
  title: string | null;
  number: number | null;
  durationMinutes: number | null;
};

export type AttemptSnapshot = {
  attemptId: string;
  learnerId: string;
  paperId: string;
  paperVersionId: string;
  attemptNumber: number;
  mode: AttemptModeValue;
  status: "IN_PROGRESS";
  revision: number;
  startedAt: string;
  deadlineAt: string | null;
  serverNow: string;
  activeDurationSeconds: number;
  currentQuestionId: string | null;
  showElapsed: boolean;
  aids: {
    viEnabled: boolean;
    practiceHintsEnabled: boolean;
  };
  paper: AttemptPaperSummary;
  sections: AttemptSection[];
  questions: AttemptQuestion[];
};

export type AttemptStartResponse = AttemptSnapshot & {
  created: boolean;
};

export type SubmissionReceipt = {
  attemptId: string;
  status: "SUBMITTED" | "REVIEWED";
  submittedAt: string;
  submissionReason: "MANUAL" | "DEADLINE";
  systemPoints: string;
  maxPoints: string;
  resultUrl: string;
};

export type AttemptReadResponse = AttemptSnapshot | SubmissionReceipt;

export type AttemptActivityState = "FOREGROUND" | "HIDDEN" | "PAUSED";

export type AttemptActivityResponse = {
  acceptedSequence: number;
  activeDurationSeconds: number;
  serverNow: string;
};

export type ChildQuestionOutcome = "CORRECT" | "REVISIT" | "BLANK";

export type AttemptResultQuestion = {
  questionId: string;
  number: number;
  section: string;
  sectionNumber: number;
  outcome: ChildQuestionOutcome;
};

export type AttemptResultTopicHighlight = {
  topic: string;
  correctCount: number;
  totalCount: number;
};

export type AttemptResultBadge = {
  code: BadgeCode;
};

export type AttemptResult = {
  receipt: SubmissionReceipt;
  learner: {
    id: string;
    nickname: string;
    grade: number;
  };
  paper: AttemptPaperSummary;
  mode: AttemptModeValue;
  attemptNumber: number;
  activeDurationSeconds: number;
  effectivePoints: string;
  maxPoints: string;
  provisional: boolean;
  totalQuestions: number;
  answeredCount: number;
  blankCount: number;
  blankNumbers: number[];
  correctCount: number;
  revisitCount: number;
  bestTopic: AttemptResultTopicHighlight | null;
  starsEarned: 1 | 2 | 3;
  retryAddedCount: number;
  earnedBadges: AttemptResultBadge[];
  outcomes: AttemptResultQuestion[];
  reviewUrl: string;
  homeUrl: string;
};

export type SystemVerdictValue = "CORRECT" | "INCORRECT" | "BLANK" | "INVALID";
export type OverrideVerdictValue = "CORRECT" | "INCORRECT";

export type ReviewOverride = {
  verdict: OverrideVerdictValue;
  reason: string | null;
  points: string;
};

export type AcceptedAnswerEntry = {
  id: string;
  text: string;
  createdAt: string;
};

export type ReviewQuestion = {
  questionId: string;
  number: number;
  section: string;
  sectionNumber: number;
  topic: string;
  type: "CHOICE" | "TEXT";
  points: string;
  originalText: string;
  translation: string | null;
  glossary: AttemptGlossaryItem[];
  figures: AttemptFigure[];
  options: AttemptChoiceOption[];
  canonicalAnswer: string;
  answer: AttemptAnswerValue;
  answered: boolean;
  flagged: boolean;
  durationSeconds: number | null;
  systemVerdict: SystemVerdictValue;
  systemPoints: string;
  effectiveVerdict: SystemVerdictValue;
  effectivePoints: string;
  override: ReviewOverride | null;
  acceptedAnswers: AcceptedAnswerEntry[];
  retryAssignment: ReviewRetryAssignment | null;
};

export type ReviewRetryAssignment = {
  retryItemId: string;
  dueAt: string;
};

export type ParentNoteSummary = {
  noteId: string;
  text: string;
  publishedAt: string;
};

/** A note on the child's Home, with the paper it was written about. */
export type HomeNote = ParentNoteSummary & {
  paper: {
    competitionCode: string;
    grade: number;
    round: string | null;
    title: string | null;
    number: number | null;
  };
};

export type ReviewTopicSummary = {
  topic: string;
  correctCount: number;
  totalCount: number;
};

export type ReviewActorSummary = {
  accountId: string;
  label: string | null;
};

export type ReviewSnapshot = {
  attemptId: string;
  learnerId: string;
  learner: {
    id: string;
    nickname: string;
    grade: number;
  };
  paperId: string;
  paperVersionId: string;
  attemptNumber: number;
  mode: AttemptModeValue;
  status: "SUBMITTED" | "REVIEWED";
  submittedAt: string;
  submissionReason: "MANUAL" | "DEADLINE";
  activeDurationSeconds: number;
  paper: AttemptPaperSummary;
  systemPoints: string;
  effectivePoints: string;
  maxPoints: string;
  provisional: boolean;
  reviewRevision: number;
  reviewedAt: string | null;
  reviewedBy: ReviewActorSummary | null;
  canManageAcceptedAnswers: boolean;
  topics: ReviewTopicSummary[];
  questions: ReviewQuestion[];
  note: ParentNoteSummary | null;
  resultUrl: string;
};

export type PaperAssignmentResponse = {
  paperId: string;
  assignedAt: string;
};

export type RetryAssignmentResponse = {
  retryItemId: string;
  questionId: string;
  dueAt: string;
  status: RetryItemStatusValue;
};

export type RetryItemStatusValue = "ACTIVE" | "GRADUATED" | "INACTIVE";
export type RetryQueueState = "DUE" | "SCHEDULED" | "EMPTY";

export type RetryHint = {
  step: number;
  text: string;
  language: "vi" | "en";
  audioMediaId: string | null;
};

export type RetryQuestionOrigin = {
  attemptId: string;
  paper: AttemptPaperSummary;
  number: number;
  topic: string;
};

export type RetryQuestionState = {
  completed: boolean;
  incorrect: boolean;
  revealed: boolean;
  coached: boolean;
  hint: RetryHint | null;
};

export type RetryQuestion = {
  questionId: string;
  retryItemId: string;
  position: number;
  type: "CHOICE" | "TEXT";
  originalText: string;
  figures: AttemptFigure[];
  options: AttemptChoiceOption[];
  parentAssigned: boolean;
  origin: RetryQuestionOrigin;
  state: RetryQuestionState;
};

export type RetrySessionResponse = {
  sessionId: string | null;
  studyDate: string;
  questions: RetryQuestion[];
  nextDueAt: string | null;
  queueState: RetryQueueState;
};

export type RetryAnswerResponse = {
  questionId: string;
  verdict: "CORRECT" | "INCORRECT";
  hint: RetryHint | null;
  solutionEligible: boolean;
  coached: boolean;
  streakAdvanced: boolean;
  correctStreak: number;
  graduated: boolean;
  butterflyEarned: boolean;
  completed: boolean;
  nextDueAt: string | null;
};

export type AidAction = "EXPLAIN" | "SOLUTION";
export type AidIntent = "OPEN" | "VIDEO_FALLBACK" | "GENERATE" | "REGENERATE";
export type AidVote = "UP" | "DOWN";

export type AidVideo = {
  url: string;
  title: string | null;
  channel: string | null;
  durationSeconds: number | null;
  timestamps: { seconds: number; label: string }[];
};

export type AidSection = { language: "vi" | "en"; text: string };

export type AidResult =
  /** `fallback` names what the written recovery action does if playback fails. */
  | { kind: "VIDEO"; video: AidVideo; fallback: "READ" | "GENERATE" | null }
  | { kind: "WRITTEN"; source: "IMPORTED"; sections: AidSection[]; figures: AttemptMediaRef[] }
  | { kind: "WRITTEN"; source: "AI"; responseId: string; sections: AidSection[]; vote: AidVote | null }
  | { kind: "GENERATE_AVAILABLE" }
  | { kind: "PENDING"; requestId: string }
  | { kind: "UNAVAILABLE"; code: "NO_SOLUTION" | "AI_UNAVAILABLE" | "GENERATION_FAILED" | "SOLUTION_INVALID" };

export type AidRatingResponse = { responseId: string; vote: AidVote; updatedAt: string };

export type AcceptedAnswerListResponse = {
  questionId: string;
  canonicalAnswer: string;
  acceptedAnswers: AcceptedAnswerEntry[];
};

export type AcceptedAnswerAddResponse = {
  status: "CREATED" | "DUPLICATE_CANONICAL" | "DUPLICATE_EXISTING";
  acceptedAnswer: AcceptedAnswerEntry | null;
};

export type AcceptedAnswerRemoveResponse = {
  answerId: string;
  removedAt: string;
};

const roundNames: Record<Locale, Record<string, { full: string; short: string }>> = {
  vi: {
    PRELIMINARY: { full: "Vòng Loại", short: "Vòng Loại" },
    HEAT: { full: "Vòng Quốc Gia", short: "Quốc Gia" },
    NATIONAL: { full: "Vòng Quốc Gia", short: "Quốc Gia" },
    FINAL: { full: "Vòng Quốc Tế", short: "Quốc Tế" },
  },
  en: {
    PRELIMINARY: { full: "Preliminary Round", short: "Preliminary" },
    HEAT: { full: "National Round", short: "National" },
    NATIONAL: { full: "National Round", short: "National" },
    FINAL: { full: "Final Round", short: "Final" },
  },
};

const unclassifiedRound: Record<Locale, string> = {
  vi: "Chưa phân vòng",
  en: "Unclassified round",
};

const topicNames: Record<Locale, Record<string, string>> = {
  vi: {
    LOGIC: "Tư duy logic",
    ARITHMETIC: "Số học",
    NUMBER_THEORY: "Lý thuyết số",
    GEOMETRY: "Hình học",
    COMBINATORICS: "Tổ hợp",
    COUNTING_SHAPES: "Đếm hình",
  },
  en: {
    LOGIC: "Logical thinking",
    ARITHMETIC: "Arithmetic",
    NUMBER_THEORY: "Number theory",
    GEOMETRY: "Geometry",
    COMBINATORICS: "Combinatorics",
    COUNTING_SHAPES: "Counting shapes",
  },
};

export function roundLabel(round: string | null, locale: Locale, short = false): string {
  if (!round) return unclassifiedRound[locale];
  const known = roundNames[locale][round];
  if (known) return short ? known.short : known.full;
  return round;
}

export function topicLabel(topic: string, locale: Locale): string {
  return topicNames[locale][topic] ?? topic;
}

export function formatPaperTitle(
  paper: {
    competitionCode: string;
    grade: number;
    round: string | null;
    title: string | null;
    number: number | null;
  },
  locale: Locale,
): string {
  if (paper.title?.trim()) return paper.title.trim();
  const gradePart = locale === "vi" ? `Lớp ${paper.grade}` : `Grade ${paper.grade}`;
  const roundPart = roundLabel(paper.round, locale, true);
  const numberPart = paper.number != null
    ? (locale === "vi" ? `Đề ${paper.number}` : `Paper ${paper.number}`)
    : null;
  return [`${paper.competitionCode} ${gradePart}`, roundPart, numberPart].filter(Boolean).join(" · ");
}

export function formatPoints(decimalText: string): string {
  if (!/^-?\d+(?:\.\d+)?$/.test(decimalText)) return decimalText;
  const [whole, fraction = ""] = decimalText.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function isAnswerPresent(answer: AttemptAnswerValue): boolean {
  if (!answer) return false;
  if ("optionId" in answer) return answer.optionId.trim().length > 0;
  return answer.text.trim().length > 0;
}
