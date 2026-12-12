import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import {
  computeAttemptStars,
  countFlowers,
  countPaperStars,
  evaluateBadges,
  type DatedGoal,
  type StudyDay,
  type SubmittedAttempt,
} from "./reward-rules";
import { studyDateOf, studyDateText } from "./study-day";
import { wordMasterProgress } from "./vocabulary";

/** Stored scores have two decimals, so cents are exact integers. */
function cents(points: Prisma.Decimal | null): bigint {
  return points == null ? 0n : BigInt(points.times(100).toFixed(0));
}

export type LearnerRewards = Awaited<ReturnType<typeof loadLearnerRewards>>;

/**
 * Read one learner's retained activity and derive every reward from it. Nothing is stored, so
 * deleting history removes what it had earned and new activity can earn it again. Profile,
 * settings and dated goals survive that deletion.
 */
export async function loadLearnerRewards(
  tx: Prisma.TransactionClient,
  familyId: string,
  learnerId: string,
  now: Date,
) {
  const today = studyDateOf(now);

  // Distinct qualifying questions per study day across paper and retry answers (OQ-09.01). A
  // vocabulary card marking makes a study day without counting as a question.
  const dayRows = await tx.$queryRaw<{ day: string; questions: number; first_at: Date }[]>`
    select day::text as day, count(distinct question_version_id)::int as questions, min(at) as first_at
    from (
      select (aa.first_answered_at at time zone 'Asia/Ho_Chi_Minh')::date as day,
             aa.question_version_id, aa.first_answered_at as at
      from imo_private.attempt_answers aa
      join imo_private.attempts a on a.id = aa.attempt_id and a.family_id = aa.family_id
      where a.family_id = ${familyId}::uuid and a.learner_id = ${learnerId}::uuid
        and aa.first_answered_at is not null
      union all
      select r.study_date as day, r.question_version_id, r.answered_at as at
      from imo_private.retry_responses r
      join imo_private.retry_sessions s on s.id = r.session_id and s.family_id = r.family_id
      where s.family_id = ${familyId}::uuid and s.learner_id = ${learnerId}::uuid
      union all
      select v.study_date as day, null::uuid as question_version_id, v.first_marked_at as at
      from imo_private.vocabulary_study_days v
      where v.family_id = ${familyId}::uuid and v.learner_id = ${learnerId}::uuid
    ) answered
    group by day
    order by day
  `;
  const studyDays: StudyDay[] = dayRows.map((row) => ({
    date: row.day,
    questionCount: row.questions,
    firstActivityAt: row.first_at,
  }));

  const goals: DatedGoal[] = (await tx.goalSetting.findMany({
    where: { learnerId, familyId },
    orderBy: { effectiveDate: "asc" },
    select: { effectiveDate: true, dailyGoal: true },
  })).map((row) => ({ effectiveDate: studyDateText(row.effectiveDate), dailyGoal: row.dailyGoal }));

  const attempts = await tx.attempt.findMany({
    where: { familyId, learnerId, status: { not: "IN_PROGRESS" }, submittedAt: { not: null } },
    orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      paperId: true,
      mode: true,
      submittedAt: true,
      submissionReason: true,
      deadlineAt: true,
      systemPoints: true,
      maxPoints: true,
      paperVersion: { select: { round: true } },
    },
  });

  // Score-dependent awards use the original system grades, never parent overrides.
  const topicRows = await tx.$queryRaw<{
    attempt_id: string; topic: string; total: number; correct: number; blank: number;
  }[]>`
    select g.attempt_id, qv.topic, count(*)::int as total,
           count(*) filter (where g.verdict = 'CORRECT')::int as correct,
           count(*) filter (where g.verdict = 'BLANK')::int as blank
    from imo_private.system_grades g
    join imo_private.attempts a on a.id = g.attempt_id and a.family_id = g.family_id
    join imo_private.question_versions qv on qv.id = g.question_version_id
    where a.family_id = ${familyId}::uuid and a.learner_id = ${learnerId}::uuid
    group by g.attempt_id, qv.topic
  `;
  const topicsByAttempt = new Map<string, SubmittedAttempt["topics"]>();
  for (const { attempt_id: attemptId, ...topic } of topicRows) {
    const list = topicsByAttempt.get(attemptId);
    if (list) list.push(topic);
    else topicsByAttempt.set(attemptId, [topic]);
  }

  const submissions: SubmittedAttempt[] = attempts.map((row) => ({
    attemptId: row.id,
    paperId: row.paperId,
    submittedAt: row.submittedAt!,
    mock: row.mode === "MOCK",
    beforeDeadline: row.submissionReason === "MANUAL" && row.deadlineAt != null && row.submittedAt! < row.deadlineAt,
    round: row.paperVersion.round,
    starTier: computeAttemptStars(cents(row.systemPoints), cents(row.maxPoints)),
    topics: topicsByAttempt.get(row.id) ?? [],
  }));

  const butterflies = (await tx.retryItem.findMany({
    where: { familyId, learnerId, butterflyEarnedAt: { not: null } },
    orderBy: { butterflyEarnedAt: "asc" },
    select: { butterflyEarnedAt: true },
  })).map((row) => row.butterflyEarnedAt!);

  const wordMaster = await wordMasterProgress(tx, familyId, learnerId);
  const badges = evaluateBadges({ submissions, studyDays, graduations: butterflies, wordMaster, today });
  const paperStars = countPaperStars(submissions);

  return {
    today,
    goals,
    studyDays,
    badges,
    // Each earned badge adds one Garden star.
    stars: paperStars + badges.filter((badge) => badge.earnedAt != null).length,
    flowers: countFlowers(studyDays, goals),
    butterflies: butterflies.length,
  };
}
