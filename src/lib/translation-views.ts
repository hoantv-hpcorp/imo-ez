import "server-only";

import { ApiProblem } from "./app-api";
import { databaseNow, isRecord, parseSupport } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { inputId, resourceId } from "./family-commands";
import { studyDateOf, studyDateValue } from "./study-day";
import type { VerifiedAccount } from "./supabase";

function questionIdOf(value: unknown) {
  try {
    return inputId(value, "questionId");
  } catch {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { questionId: "INVALID_ID" } });
  }
}

/**
 * Record that the child opened the VI panel. The first reveal of a question on a study day counts,
 * across attempts; repeating the same request returns the same answer.
 */
export function recordTranslationView(
  account: VerifiedAccount,
  attemptParam: string,
  input: Record<string, unknown>,
  key: string,
): Promise<{ counted: boolean }> {
  const attemptId = resourceId(attemptParam);
  const questionId = questionIdOf(input.questionId);

  return withAccountTransaction(account, async (tx) => {
    const { familyId } = await requireMembership(tx, account.id);
    const attempt = await tx.attempt.findFirst({
      where: { id: attemptId, familyId },
      select: { learnerId: true, paperVersionId: true, status: true, viEnabled: true, deadlineAt: true },
    });
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
    const now = await databaseNow(tx);
    if (attempt.status !== "IN_PROGRESS" || (attempt.deadlineAt && now >= attempt.deadlineAt)) {
      throw new ApiProblem(409, "ATTEMPT_FINALIZED");
    }

    const placement = await tx.paperQuestion.findFirst({
      where: { paperVersionId: attempt.paperVersionId, questionVersionId: questionId },
      select: { questionVersion: { select: { content: true } } },
    });
    if (!placement) throw new ApiProblem(404, "NOT_FOUND");
    const content = placement.questionVersion.content;
    if (!attempt.viEnabled || !parseSupport(isRecord(content) ? content.support : null)) {
      throw new ApiProblem(422, "INVALID_INPUT", { fields: { questionId: "NO_TRANSLATION" } });
    }

    const identity = {
      learnerId: attempt.learnerId,
      questionVersionId: questionId,
      studyDate: studyDateValue(studyDateOf(now)),
    };
    await tx.translationView.createMany({
      data: [{
        ...identity,
        familyId,
        attemptId,
        paperVersionId: attempt.paperVersionId,
        requestKey: key,
        viewedAt: now,
      }],
      skipDuplicates: true,
    });
    const stored = await tx.translationView.findFirst({
      where: { ...identity, familyId },
      select: { requestKey: true, attemptId: true },
    });
    return { counted: stored?.requestKey === key && stored.attemptId === attemptId };
  });
}
