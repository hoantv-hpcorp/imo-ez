import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { resourceId } from "./family-commands";
import { aiLanguages, defaultDailyGoal, type AiLanguage, type LearnerSettingsView } from "./settings-types";
import { nextStudyDayStart, studyDateOf, studyDateText, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";

async function requireLearner(tx: Prisma.TransactionClient, familyId: string, learnerId: string) {
  const learner = await tx.learner.findFirst({ where: { id: learnerId, familyId }, select: { id: true } });
  if (!learner) throw new ApiProblem(404, "NOT_FOUND");
}

async function settingsView(tx: Prisma.TransactionClient, learnerId: string): Promise<LearnerSettingsView> {
  const today = studyDateValue(studyDateOf(await databaseNow(tx)));
  const settings = await tx.learnerSettings.findUnique({
    where: { learnerId },
    select: { viEnabled: true, practiceHintsEnabled: true, aiLanguage: true },
  });
  const current = await tx.goalSetting.findFirst({
    where: { learnerId, effectiveDate: { lte: today } },
    orderBy: { effectiveDate: "desc" },
    select: { dailyGoal: true },
  });
  const next = await tx.goalSetting.findFirst({
    where: { learnerId, effectiveDate: { gt: today } },
    orderBy: { effectiveDate: "asc" },
    select: { dailyGoal: true, effectiveDate: true },
  });
  const dailyGoal = current?.dailyGoal ?? defaultDailyGoal;
  return {
    learnerId,
    dailyGoal,
    pendingGoal: next && next.dailyGoal !== dailyGoal
      ? { dailyGoal: next.dailyGoal, effectiveStudyDate: studyDateText(next.effectiveDate) }
      : null,
    viEnabled: settings?.viEnabled ?? true,
    practiceHintsEnabled: settings?.practiceHintsEnabled ?? true,
    aiLanguage: (settings?.aiLanguage ?? "VI") as AiLanguage,
  };
}

export function getLearnerSettings(account: VerifiedAccount, learnerParam: string) {
  const learnerId = resourceId(learnerParam);
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    await requireLearner(tx, familyId, learnerId);
    return settingsView(tx, learnerId);
  });
}

type SettingsChange = { dailyGoal?: number; viEnabled?: boolean; practiceHintsEnabled?: boolean; aiLanguage?: AiLanguage };

function settingsInput(input: Record<string, unknown>): SettingsChange {
  const fields: Record<string, string> = {};
  const result: SettingsChange = {};
  if (input.dailyGoal !== undefined) {
    const goal = input.dailyGoal;
    if (typeof goal !== "number" || !Number.isInteger(goal) || goal < 1 || goal > 30) fields.dailyGoal = "INVALID_GOAL";
    else result.dailyGoal = goal;
  }
  for (const name of ["viEnabled", "practiceHintsEnabled"] as const) {
    const value = input[name];
    if (value === undefined) continue;
    if (typeof value !== "boolean") fields[name] = "INVALID_BOOLEAN";
    else result[name] = value;
  }
  if (input.aiLanguage !== undefined) {
    if (!aiLanguages.includes(input.aiLanguage as AiLanguage)) fields.aiLanguage = "INVALID_LANGUAGE";
    else result.aiLanguage = input.aiLanguage as AiLanguage;
  }
  if (Object.keys(fields).length || !Object.keys(result).length) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields });
  }
  return result;
}

/**
 * Change one learner's settings. A new daily goal starts on the next study day (OQ-09). Aid
 * permissions are read when an attempt starts, so an unfinished attempt keeps its own (FR-34).
 */
export function updateLearnerSettings(account: VerifiedAccount, learnerParam: string, input: Record<string, unknown>) {
  const learnerId = resourceId(learnerParam);
  const { dailyGoal, ...aids } = settingsInput(input);
  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id, true);
    await requireLearner(tx, familyId, learnerId);
    const now = await databaseNow(tx);
    if (Object.keys(aids).length) {
      await tx.learnerSettings.upsert({
        where: { learnerId },
        create: { learnerId, familyId, ...aids, updatedAt: now },
        update: { ...aids, updatedAt: now },
      });
    }
    if (dailyGoal !== undefined) {
      const effectiveDate = studyDateValue(studyDateOf(nextStudyDayStart(now)));
      await tx.goalSetting.upsert({
        where: { learnerId_effectiveDate: { learnerId, effectiveDate } },
        create: { learnerId, familyId, effectiveDate, dailyGoal },
        update: { dailyGoal },
      });
    }
    return settingsView(tx, learnerId);
  });
}
