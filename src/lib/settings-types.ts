export const aiLanguages = ["VI", "EN", "BILINGUAL"] as const;
export type AiLanguage = (typeof aiLanguages)[number];
export const defaultDailyGoal = 10;

export type LearnerSettingsView = {
  learnerId: string;
  dailyGoal: number;
  pendingGoal: { dailyGoal: number; effectiveStudyDate: string } | null;
  viEnabled: boolean;
  practiceHintsEnabled: boolean;
  aiLanguage: AiLanguage;
};

export type DeletionResult = { learnerId: string; deletedAt: string };
export type HistoryDeletionResult = DeletionResult & { historyRevision: number };
export type HistoryDeletionStatus = { lastDeletion: { deletedAt: string; historyRevision: number } | null };

export type DeliveryStatus = { state: "QUEUED" | "SENT" | "FAILED"; at: string };
export type NotificationSettingsView = {
  weeklyEmail: boolean;
  submissionEmail: boolean;
  deliveries: { weekly: DeliveryStatus | null; submission: DeliveryStatus | null };
};
