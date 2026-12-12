import type {
  AttemptModeValue as AttemptMode,
  AttemptStatusValue as AttemptStatus,
  SystemVerdictValue as SystemVerdict,
} from "./paper-types";

/** Paper display metadata shared by the dashboard, History and comparison. */
export type InsightPaper = {
  paperId: string;
  competitionCode: string;
  grade: number;
  year: number;
  round: string | null;
  title: string | null;
  number: number | null;
};

export type HistoryStatusFilter = "ALL" | "PENDING_REVIEW" | "UNFINISHED";

/** One attempt as listed on the dashboard and in History (FR-31). */
export type AttemptSummary = {
  attemptId: string;
  paperVersionId: string;
  paper: InsightPaper;
  attemptNumber: number;
  mode: AttemptMode;
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  submissionReason: "MANUAL" | "DEADLINE" | null;
  /** Submission date for finished attempts, start date for unfinished ones, as a study date. */
  listedOn: string;
  activeDurationSeconds: number;
  answeredCount: number;
  totalCount: number;
  flaggedCount: number;
  effectivePoints: string | null;
  maxPoints: string | null;
  /** Effective points / max points × 100, rounded to a whole percentage point. */
  percent: number | null;
  provisional: boolean;
  reviewedByLabel: string | null;
  /** Rounded percentages of this paper's submissions up to and including this one, oldest first. */
  paperTrend: number[];
  /** Rounded percentage of the previous submission of the same paper, if any. */
  previousPercent: number | null;
  href: string;
};

export type HistoryMonthGroup = { month: string; attempts: AttemptSummary[] };

export type ComparablePaper = {
  paper: InsightPaper;
  submittedCount: number;
  latestSubmittedAt: string;
};

export type LearnerHistory = {
  learnerId: string;
  status: HistoryStatusFilter;
  counts: { all: number; pendingReview: number; unfinished: number };
  monthGroups: HistoryMonthGroup[];
  nextCursor: string | null;
  comparablePapers: ComparablePaper[];
};

export type ComparisonAttempt = {
  attemptId: string;
  attemptNumber: number;
  paperVersionId: string;
  mode: AttemptMode;
  submittedAt: string;
  activeDurationSeconds: number;
  effectivePoints: string;
  maxPoints: string;
  percent: number;
  provisional: boolean;
};

export type ComparisonQuestion = {
  questionId: string;
  number: number;
  topic: string;
  earlier: SystemVerdict;
  later: SystemVerdict;
};

export type PaperComparison =
  | {
    eligible: false;
    learnerId: string;
    paper: InsightPaper;
    submittedCount: number;
    requiredCount: number;
    submissions: ComparisonAttempt[];
  }
  | {
    eligible: true;
    learnerId: string;
    paper: InsightPaper;
    submittedCount: number;
    requiredCount: number;
    /** Every retained submission of the paper, newest first, for choosing another pair. */
    submissions: ComparisonAttempt[];
    earlier: ComparisonAttempt;
    later: ComparisonAttempt;
    percentagePointDifference: number;
    versionChanged: boolean;
    sharedQuestionCount: number;
    questions: ComparisonQuestion[];
  };

export type ScoreSummary = {
  paperCount: number;
  averagePercent: number | null;
  activeSeconds: number;
  studyDays: number;
};

export type TrendPoint = {
  attemptId: string;
  paper: InsightPaper;
  attemptNumber: number;
  submittedAt: string;
  studyDate: string;
  percent: number;
  provisional: boolean;
};

export type RetakeSeries = {
  paper: InsightPaper;
  points: { attemptId: string; attemptNumber: number; studyDate: string; percent: number }[];
};

export type TopicPerformance = {
  topic: string;
  correctCount: number;
  totalCount: number;
  percent: number | null;
  rated: boolean;
};

export type CalendarDay = {
  date: string;
  questionCount: number;
  level: 0 | 1 | 2 | 3;
  vocabularyOnly: boolean;
  upcoming: boolean;
};

export type RetryTarget = { attemptId: string; questionId: string };

export type Recommendation =
  | { kind: "VOCABULARY"; deckId: string; terms: string[] }
  | {
    kind: "TOPIC_RETRY";
    topic: string;
    percent: number;
    dueCount: number;
    assigned: boolean;
    targets: RetryTarget[];
  }
  | {
    kind: "TOPIC_PAPER";
    topic: string;
    percent: number;
    paper: InsightPaper;
    assigned: boolean;
  }
  | { kind: "TOPIC_STRENGTH"; topic: string; percent: number };

export type LearnerDashboard = {
  learnerId: string;
  grade: number;
  today: string;
  window: { start: string; end: string };
  priorWindow: { start: string; end: string };
  current: ScoreSummary;
  prior: ScoreSummary;
  retry: { trackedCount: number; graduatedCount: number; dueCount: number };
  trend: TrendPoint[];
  retakeSeries: RetakeSeries | null;
  dailyActivity: { date: string; activeSeconds: number }[];
  topics: TopicPerformance[];
  minimumTopicOutcomes: number;
  calendar: CalendarDay[][];
  recentAttempts: AttemptSummary[];
  recommendations: Recommendation[];
  hasAttempts: boolean;
  pendingReviewCount: number;
};
