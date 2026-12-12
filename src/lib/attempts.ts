import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { checkReceipt, fingerprint, requireMembership } from "./family";
import { inputId, resourceId } from "./family-commands";
import { finalizeAttemptInTransaction } from "./grading";
import {
  isAnswerPresent,
  timedModesEnabled,
  type AttemptAnswerValue,
  type AttemptChoiceOption,
  type AttemptFigure,
  type AttemptGlossaryItem,
  type AttemptHintStep,
  type AttemptMediaRef,
  type AttemptModeValue,
  type AttemptQuestion,
  type AttemptReadResponse,
  type AttemptSection,
  type AttemptSnapshot,
  type AttemptStartResponse,
  type SubmissionReceipt,
} from "./paper-types";
import type { VerifiedAccount } from "./supabase";

type StoredSupport =
  | { type: "translation"; text: string }
  | { type: "vocabulary"; items: { en: string; vi: string }[] }
  | null;

type StoredOption =
  | { id: string; text: string; mediaPosition?: undefined }
  | { id: string; mediaPosition: number; text?: undefined };

type StoredHint = {
  text: string;
  language: "vi" | "en";
  mediaPosition: number | null;
};

type StoredContent = {
  originalText?: unknown;
  support?: unknown;
  options?: unknown;
  hints?: unknown;
};

export async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const [row] = await tx.$queryRaw<{ instant: Date }[]>`select clock_timestamp() as instant`;
  return row.instant;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseSupport(raw: unknown): StoredSupport {
  if (!isRecord(raw)) return null;
  if (raw.type === "translation" && typeof raw.text === "string" && raw.text.trim()) {
    return { type: "translation", text: raw.text };
  }
  if (raw.type === "vocabulary" && Array.isArray(raw.items)) {
    const items: AttemptGlossaryItem[] = [];
    for (const entry of raw.items) {
      if (isRecord(entry) && typeof entry.en === "string" && typeof entry.vi === "string") {
        items.push({ en: entry.en, vi: entry.vi });
      }
    }
    return items.length ? { type: "vocabulary", items } : null;
  }
  return null;
}

export function parseOptions(raw: unknown): StoredOption[] {
  if (!Array.isArray(raw)) return [];
  const options: StoredOption[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id.trim()) continue;
    if (typeof item.text === "string") {
      options.push({ id: item.id, text: item.text });
    } else if (typeof item.mediaPosition === "number" && Number.isInteger(item.mediaPosition)) {
      options.push({ id: item.id, mediaPosition: item.mediaPosition });
    }
  }
  return options;
}

export function parseHints(raw: unknown): StoredHint[] {
  if (!Array.isArray(raw)) return [];
  const hints: StoredHint[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.text !== "string" || !item.text.trim()) continue;
    const language = item.language === "en" ? "en" : item.language === "vi" ? "vi" : null;
    if (!language) continue;
    const mediaPosition = typeof item.mediaPosition === "number" && Number.isInteger(item.mediaPosition)
      ? item.mediaPosition
      : null;
    hints.push({ text: item.text, language, mediaPosition });
  }
  return hints;
}

export const attemptSelect = {
  id: true,
  familyId: true,
  learnerId: true,
  paperId: true,
  paperVersionId: true,
  attemptNumber: true,
  mode: true,
  status: true,
  revision: true,
  showElapsed: true,
  viEnabled: true,
  practiceHintsEnabled: true,
  currentQuestionId: true,
  startedAt: true,
  deadlineAt: true,
  activeDurationSeconds: true,
  activeDurationMs: true,
  activeSessionId: true,
  activeQuestionId: true,
  lastActivityAt: true,
  submittedAt: true,
  submissionReason: true,
  systemPoints: true,
  effectivePoints: true,
  maxPoints: true,
} as const;

export type AttemptRow = Prisma.AttemptGetPayload<{ select: typeof attemptSelect }>;

export function toSubmissionReceipt(attempt: AttemptRow): SubmissionReceipt {
  if (
    attempt.status === "IN_PROGRESS"
    || !attempt.submittedAt
    || !attempt.submissionReason
    || attempt.systemPoints == null
    || attempt.maxPoints == null
  ) {
    throw new Error("Attempt is not finalized");
  }
  return {
    attemptId: attempt.id,
    status: attempt.status,
    submittedAt: attempt.submittedAt.toISOString(),
    submissionReason: attempt.submissionReason,
    systemPoints: attempt.systemPoints.toFixed(2),
    maxPoints: attempt.maxPoints.toFixed(2),
    resultUrl: `/attempts/${attempt.id}/result`,
  };
}

export async function buildAttemptSnapshot(
  tx: Prisma.TransactionClient,
  attempt: AttemptRow,
  now?: Date,
): Promise<AttemptSnapshot> {
  const serverNow = now ?? await databaseNow(tx);
  const version = await tx.paperVersion.findUnique({
    where: { id: attempt.paperVersionId },
    select: {
      grade: true,
      year: true,
      round: true,
      title: true,
      number: true,
      durationMinutes: true,
      sections: true,
      paper: {
        select: {
          competitionCode: true,
        },
      },
      questions: {
        orderBy: { position: "asc" },
        select: {
          position: true,
          section: true,
          questionVersion: {
            select: {
              id: true,
              type: true,
              points: true,
              topic: true,
              content: true,
              media: {
                where: {
                  purpose: {
                    in: attempt.mode === "PRACTICE" && attempt.practiceHintsEnabled
                      ? ["QUESTION_SNAPSHOT", "FIGURE", "OPTION", "HINT_AUDIO"]
                      : ["QUESTION_SNAPSHOT", "FIGURE", "OPTION"],
                  },
                },
                orderBy: [{ purpose: "asc" }, { position: "asc" }],
                select: {
                  purpose: true,
                  position: true,
                  assetId: true,
                  altText: true,
                  essential: true,
                  asset: {
                    select: {
                      width: true,
                      height: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!version) throw new ApiProblem(404, "NOT_FOUND");

  const savedAnswers = await tx.attemptAnswer.findMany({
    where: { attemptId: attempt.id, familyId: attempt.familyId },
    select: {
      questionVersionId: true,
      optionId: true,
      textAnswer: true,
      flagged: true,
    },
  });
  const answerMap = new Map(savedAnswers.map((row) => [row.questionVersionId, row]));

  const declaredSections = Array.isArray(version.sections)
    ? version.sections.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const sectionCodes: string[] = [...declaredSections];
  for (const placement of version.questions) {
    if (!sectionCodes.includes(placement.section)) sectionCodes.push(placement.section);
  }
  const sectionNumberByCode = new Map(sectionCodes.map((code, index) => [code, index + 1]));

  const hintsPermitted = attempt.mode === "PRACTICE" && attempt.practiceHintsEnabled;
  const questions: AttemptQuestion[] = [];

  for (const placement of version.questions) {
    const qv = placement.questionVersion;
    const rawContent: StoredContent = isRecord(qv.content) ? qv.content : {};
    const originalText = typeof rawContent.originalText === "string" ? rawContent.originalText : "";
    const support = parseSupport(rawContent.support);
    const storedOptions = parseOptions(rawContent.options);
    const storedHints = parseHints(rawContent.hints);

    const figures: AttemptFigure[] = [];
    const optionMedia = new Map<number, AttemptMediaRef>();
    const hintAudio = new Map<number, string>();

    for (const item of qv.media) {
      const ref: AttemptMediaRef = {
        mediaId: item.assetId,
        width: item.asset.width,
        height: item.asset.height,
        altText: item.altText,
        essential: item.essential,
      };
      if (item.purpose === "QUESTION_SNAPSHOT" || item.purpose === "FIGURE") {
        figures.push({
          ...ref,
          purpose: item.purpose,
          position: item.position,
        });
      } else if (item.purpose === "OPTION") {
        optionMedia.set(item.position, ref);
      } else if (item.purpose === "HINT_AUDIO" && hintsPermitted) {
        hintAudio.set(item.position, item.assetId);
      }
    }
    figures.sort((a, b) => {
      if (a.purpose !== b.purpose) return a.purpose === "QUESTION_SNAPSHOT" ? -1 : 1;
      return a.position - b.position;
    });

    const options: AttemptChoiceOption[] = qv.type === "CHOICE"
      ? storedOptions.map((opt) => ({
        id: opt.id,
        text: "text" in opt && typeof opt.text === "string" ? opt.text : null,
        media: "mediaPosition" in opt && typeof opt.mediaPosition === "number"
          ? optionMedia.get(opt.mediaPosition) ?? null
          : null,
      }))
      : [];

    const saved = answerMap.get(qv.id);
    let answer: AttemptAnswerValue = null;
    if (saved) {
      if (qv.type === "CHOICE" && saved.optionId != null) {
        answer = { optionId: saved.optionId };
      } else if (qv.type === "TEXT" && saved.textAnswer != null) {
        answer = { text: saved.textAnswer };
      }
    }

    const question: AttemptQuestion = {
      questionId: qv.id,
      number: placement.position,
      section: placement.section,
      sectionNumber: sectionNumberByCode.get(placement.section) ?? 1,
      type: qv.type,
      points: qv.points.toFixed(2),
      originalText,
      ...(attempt.viEnabled
        ? {
          translation: support?.type === "translation" ? support.text : null,
          ...(support?.type === "vocabulary" ? { glossary: support.items } : {}),
        }
        : {}),
      ...(hintsPermitted
        ? {
          hints: storedHints.map((hint, idx): AttemptHintStep => ({
            step: idx + 1,
            text: hint.text,
            language: hint.language,
            audioMediaId: hint.mediaPosition != null ? hintAudio.get(hint.mediaPosition) ?? null : null,
          })),
        }
        : {}),
      figures,
      options,
      answer,
      answered: isAnswerPresent(answer),
      flagged: saved?.flagged ?? false,
    };
    questions.push(question);
  }

  const sections: AttemptSection[] = sectionCodes
    .map((code, index) => {
      const inSection = questions.filter((q) => q.section === code);
      return {
        sectionNumber: index + 1,
        code,
        questionIds: inSection.map((q) => q.questionId),
        answeredCount: inSection.filter((q) => q.answered).length,
        totalCount: inSection.length,
      };
    })
    .filter((sec) => sec.totalCount > 0);

  const validCurrentId = attempt.currentQuestionId && questions.some((q) => q.questionId === attempt.currentQuestionId)
    ? attempt.currentQuestionId
    : null;

  return {
    attemptId: attempt.id,
    learnerId: attempt.learnerId,
    paperId: attempt.paperId,
    paperVersionId: attempt.paperVersionId,
    attemptNumber: attempt.attemptNumber,
    mode: attempt.mode,
    status: "IN_PROGRESS",
    revision: attempt.revision,
    startedAt: attempt.startedAt.toISOString(),
    deadlineAt: attempt.deadlineAt ? attempt.deadlineAt.toISOString() : null,
    serverNow: serverNow.toISOString(),
    activeDurationSeconds: attempt.activeDurationSeconds,
    currentQuestionId: validCurrentId,
    showElapsed: attempt.showElapsed,
    aids: {
      viEnabled: attempt.viEnabled,
      practiceHintsEnabled: hintsPermitted,
    },
    paper: {
      competitionCode: version.paper.competitionCode,
      grade: version.grade,
      year: version.year,
      round: version.round,
      title: version.title,
      number: version.number,
      durationMinutes: version.durationMinutes,
    },
    sections,
    questions,
  };
}

function parseStartInput(body: Record<string, unknown>) {
  const fields: Record<string, string> = {};
  let learnerId = "";
  let paperId = "";
  try {
    learnerId = inputId(body.learnerId, "learnerId");
  } catch {
    fields.learnerId = "INVALID_ID";
  }
  try {
    paperId = inputId(body.paperId, "paperId");
  } catch {
    fields.paperId = "INVALID_ID";
  }

  const mode = body.mode;
  let validMode: AttemptModeValue = "PRACTICE";
  if (mode !== "PRACTICE" && mode !== "MOCK") {
    fields.mode = "INVALID_MODE";
  } else {
    validMode = mode;
  }

  let showElapsed = false;
  if (Object.hasOwn(body, "showElapsed") && body.showElapsed !== undefined) {
    if (typeof body.showElapsed !== "boolean") {
      fields.showElapsed = "INVALID_BOOLEAN";
    } else if (validMode === "MOCK" && body.showElapsed) {
      fields.showElapsed = "INVALID_FOR_MOCK";
    } else {
      showElapsed = body.showElapsed;
    }
  }

  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });
  return { learnerId, paperId, mode: validMode, showElapsed };
}

export function startAttempt(
  account: VerifiedAccount,
  body: Record<string, unknown>,
  key: string,
): Promise<AttemptStartResponse> {
  const input = parseStartInput(body);
  const action = "START_ATTEMPT";
  const requestHash = fingerprint(input);

  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);

    const [learner] = await tx.$queryRaw<{ id: string; grade: number }[]>`
      select id, grade from imo_private.learners
      where id = ${input.learnerId}::uuid and family_id = ${member.familyId}::uuid
      for update
    `;
    if (!learner) throw new ApiProblem(404, "NOT_FOUND");

    const receipt = await tx.familyActionReceipt.findUnique({
      where: { accountId_action_key: { accountId: account.id, action, key } },
    });
    if (receipt) {
      checkReceipt(receipt, member.familyId, requestHash);
      const saved = receipt.result as unknown as AttemptStartResponse;
      const stillOwned = await tx.attempt.findFirst({
        where: { id: saved.attemptId, familyId: member.familyId, learnerId: learner.id },
        select: { id: true },
      });
      if (!stillOwned) throw new ApiProblem(404, "NOT_FOUND");
      return saved;
    }

    const now = await databaseNow(tx);

    const existing = await tx.attempt.findFirst({
      where: {
        familyId: member.familyId,
        learnerId: learner.id,
        paperId: input.paperId,
        status: "IN_PROGRESS",
      },
      select: attemptSelect,
    });
    if (existing) {
      if (existing.mode === "MOCK" && existing.deadlineAt != null && now >= existing.deadlineAt) {
        await finalizeAttemptInTransaction(tx, {
          attemptId: existing.id,
          familyId: member.familyId,
          reason: "DEADLINE",
        });
      } else {
        const snapshot = await buildAttemptSnapshot(tx, existing, now);
        const response: AttemptStartResponse = { ...snapshot, created: false };
        await tx.familyActionReceipt.create({
          data: {
            accountId: account.id,
            familyId: member.familyId,
            action,
            key,
            fingerprint: requestHash,
            result: response as unknown as Prisma.InputJsonObject,
          },
        });
        return response;
      }
    }

    const paper = await tx.paper.findUnique({
      where: { id: input.paperId },
      select: {
        id: true,
        locked: true,
        currentVersion: {
          select: {
            id: true,
            grade: true,
            durationMinutes: true,
          },
        },
      },
    });
    if (!paper || !paper.currentVersion || paper.currentVersion.grade !== learner.grade) {
      throw new ApiProblem(404, "NOT_FOUND");
    }
    if (paper.locked) {
      throw new ApiProblem(409, "PAPER_LOCKED", {
        current: { paperId: paper.id, locked: true, openAttemptId: null },
      });
    }
    if (input.mode === "MOCK" && (!timedModesEnabled || paper.currentVersion.durationMinutes == null)) {
      throw new ApiProblem(422, "INVALID_INPUT", { fields: { mode: "MOCK_UNAVAILABLE" } });
    }

    const settings = await tx.learnerSettings.findUnique({
      where: { learnerId: learner.id },
      select: { viEnabled: true, practiceHintsEnabled: true },
    });
    const lastAttempt = await tx.attempt.findFirst({
      where: { familyId: member.familyId, learnerId: learner.id, paperId: paper.id },
      orderBy: { attemptNumber: "desc" },
      select: { attemptNumber: true },
    });
    const attemptNumber = (lastAttempt?.attemptNumber ?? 0) + 1;
    const deadlineAt = input.mode === "MOCK" && paper.currentVersion.durationMinutes != null
      ? new Date(now.getTime() + paper.currentVersion.durationMinutes * 60_000)
      : null;

    const created = await tx.attempt.create({
      data: {
        familyId: member.familyId,
        learnerId: learner.id,
        paperId: paper.id,
        paperVersionId: paper.currentVersion.id,
        attemptNumber,
        mode: input.mode,
        status: "IN_PROGRESS",
        revision: 1,
        showElapsed: timedModesEnabled && input.mode === "PRACTICE" ? input.showElapsed : false,
        viEnabled: settings?.viEnabled ?? true,
        practiceHintsEnabled: settings?.practiceHintsEnabled ?? true,
        startedAt: now,
        deadlineAt,
      },
      select: attemptSelect,
    });

    const snapshot = await buildAttemptSnapshot(tx, created, now);
    const response: AttemptStartResponse = { ...snapshot, created: true };
    await tx.familyActionReceipt.create({
      data: {
        accountId: account.id,
        familyId: member.familyId,
        action,
        key,
        fingerprint: requestHash,
        result: response as unknown as Prisma.InputJsonObject,
      },
    });
    return response;
  });
}

export function getAttempt(account: VerifiedAccount, attemptParam: string): Promise<AttemptReadResponse> {
  const attemptId = resourceId(attemptParam);
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const attempt = await tx.attempt.findFirst({
      where: { id: attemptId, familyId: member.familyId },
      select: attemptSelect,
    });
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
    if (attempt.status !== "IN_PROGRESS") return toSubmissionReceipt(attempt);

    const now = await databaseNow(tx);
    if (attempt.mode === "MOCK" && attempt.deadlineAt != null && now >= attempt.deadlineAt) {
      return finalizeAttemptInTransaction(tx, {
        attemptId: attempt.id,
        familyId: member.familyId,
        reason: "DEADLINE",
      });
    }
    return buildAttemptSnapshot(tx, attempt, now);
  });
}

type ValidatedEdit = {
  questionId: string;
  hasAnswer: boolean;
  optionId: string | null;
  textAnswer: string | null;
  hasFlag: boolean;
  flagged: boolean;
};

type QuestionMeta = {
  type: "CHOICE" | "TEXT";
  optionIds: Set<string>;
};

function validatePatchInput(
  body: Record<string, unknown>,
  questionsById: Map<string, QuestionMeta>,
) {
  const fields: Record<string, string> = {};
  const revision = body.revision;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    fields.revision = "INVALID_REVISION";
  }

  let hasCurrentQuestion = false;
  let currentQuestionId: string | undefined;
  if (Object.hasOwn(body, "currentQuestionId") && body.currentQuestionId !== undefined) {
    hasCurrentQuestion = true;
    if (typeof body.currentQuestionId !== "string") {
      fields.currentQuestionId = "INVALID_QUESTION_ID";
    } else {
      const normalized = body.currentQuestionId.toLowerCase();
      if (!questionsById.has(normalized)) {
        fields.currentQuestionId = "UNKNOWN_QUESTION";
      } else {
        currentQuestionId = normalized;
      }
    }
  }

  const edits: ValidatedEdit[] = [];
  let hasEdits = false;
  if (Object.hasOwn(body, "edits") && body.edits !== undefined) {
    if (!Array.isArray(body.edits) || body.edits.length === 0 || body.edits.length > 100) {
      fields.edits = "INVALID_EDITS";
    } else {
      hasEdits = true;
      const seenQuestions = new Set<string>();
      for (const [index, rawEdit] of body.edits.entries()) {
        const prefix = `edits.${index}`;
        if (!isRecord(rawEdit)) {
          fields[prefix] = "INVALID_EDIT";
          continue;
        }
        const qId = typeof rawEdit.questionId === "string" ? rawEdit.questionId.toLowerCase() : "";
        const meta = questionsById.get(qId);
        if (!meta) {
          fields[`${prefix}.questionId`] = "UNKNOWN_QUESTION";
          continue;
        }
        if (seenQuestions.has(qId)) {
          fields[`${prefix}.questionId`] = "DUPLICATE_QUESTION_EDIT";
          continue;
        }
        seenQuestions.add(qId);

        const hasAnswer = Object.hasOwn(rawEdit, "answer") && rawEdit.answer !== undefined;
        const hasFlag = Object.hasOwn(rawEdit, "flagged") && rawEdit.flagged !== undefined;
        if (!hasAnswer && !hasFlag) {
          fields[prefix] = "EMPTY_EDIT";
          continue;
        }

        let flagged = false;
        if (hasFlag) {
          if (typeof rawEdit.flagged !== "boolean") {
            fields[`${prefix}.flagged`] = "INVALID_FLAG";
          } else {
            flagged = rawEdit.flagged;
          }
        }

        let optionId: string | null = null;
        let textAnswer: string | null = null;
        if (hasAnswer) {
          const ans = rawEdit.answer;
          if (ans === null) {
            optionId = null;
            textAnswer = null;
          } else if (!isRecord(ans)) {
            fields[`${prefix}.answer`] = "INVALID_ANSWER";
          } else if (meta.type === "CHOICE") {
            const keys = Object.keys(ans);
            if (
              keys.length !== 1
              || keys[0] !== "optionId"
              || typeof ans.optionId !== "string"
              || !meta.optionIds.has(ans.optionId)
            ) {
              fields[`${prefix}.answer`] = "INVALID_OPTION";
            } else {
              optionId = ans.optionId;
            }
          } else {
            const keys = Object.keys(ans);
            if (keys.length !== 1 || keys[0] !== "text" || typeof ans.text !== "string" || ans.text.includes("\0")) {
              fields[`${prefix}.answer`] = "INVALID_TEXT";
            } else if ([...ans.text].length > 200) {
              fields[`${prefix}.answer`] = "ANSWER_TOO_LONG";
            } else {
              textAnswer = ans.text;
            }
          }
        }

        edits.push({
          questionId: qId,
          hasAnswer,
          optionId,
          textAnswer,
          hasFlag,
          flagged,
        });
      }
    }
  }

  if (!hasCurrentQuestion && !hasEdits && !Object.keys(fields).length) {
    fields.edits = "CHANGES_REQUIRED";
  }
  if (Object.keys(fields).length) throw new ApiProblem(422, "INVALID_INPUT", { fields });

  return {
    revision: revision as number,
    hasCurrentQuestion,
    currentQuestionId,
    edits,
  };
}

export async function saveAttempt(
  account: VerifiedAccount,
  attemptParam: string,
  body: Record<string, unknown>,
): Promise<AttemptSnapshot> {
  const attemptId = resourceId(attemptParam);
  const outcome = await withAccountTransaction<
    { ok: true; snapshot: AttemptSnapshot } | { ok: false; finalized: SubmissionReceipt }
  >(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      select id from imo_private.attempts
      where id = ${attemptId}::uuid and family_id = ${member.familyId}::uuid
      for update
    `;
    const attempt = await tx.attempt.findFirst({
      where: { id: locked?.id ?? attemptId, familyId: member.familyId },
      select: attemptSelect,
    });
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");
    if (attempt.status !== "IN_PROGRESS") {
      throw new ApiProblem(409, "ATTEMPT_FINALIZED", { current: toSubmissionReceipt(attempt) });
    }
    if (!locked) throw new ApiProblem(404, "NOT_FOUND");

    const now = await databaseNow(tx);
    if (attempt.mode === "MOCK" && attempt.deadlineAt != null && now >= attempt.deadlineAt) {
      // Commit deadline finalization before rejecting the late write with 409 ATTEMPT_FINALIZED.
      const finalized = await finalizeAttemptInTransaction(tx, {
        attemptId: attempt.id,
        familyId: member.familyId,
        reason: "DEADLINE",
      });
      return { ok: false, finalized };
    }

    const placements = await tx.paperQuestion.findMany({
      where: { paperVersionId: attempt.paperVersionId },
      select: {
        questionVersion: {
          select: {
            id: true,
            type: true,
            content: true,
          },
        },
      },
    });
    const questionsById = new Map<string, QuestionMeta>();
    for (const { questionVersion } of placements) {
      const content: StoredContent = isRecord(questionVersion.content) ? questionVersion.content : {};
      const opts = parseOptions(content.options);
      questionsById.set(questionVersion.id.toLowerCase(), {
        type: questionVersion.type,
        optionIds: new Set(opts.map((opt) => opt.id)),
      });
    }

    const patch = validatePatchInput(body, questionsById);

    if (patch.revision !== attempt.revision) {
      const current = await buildAttemptSnapshot(tx, attempt, now);
      throw new ApiProblem(409, "ATTEMPT_REVISION_STALE", { current });
    }

    // Position is per-device navigation state: it never bumps the revision, so moving between
    // questions on one device does not make another device's next answer save stale.
    const positionChanged = patch.hasCurrentQuestion && patch.currentQuestionId !== attempt.currentQuestionId;
    if (patch.edits.length === 0) {
      if (!positionChanged) return { ok: true, snapshot: await buildAttemptSnapshot(tx, attempt, now) };
      const moved = await tx.attempt.update({
        where: { id: attempt.id },
        data: { currentQuestionId: patch.currentQuestionId },
        select: attemptSelect,
      });
      return { ok: true, snapshot: await buildAttemptSnapshot(tx, moved, now) };
    }

    // One statement per edit: an answer-only edit keeps the saved flag and a flag-only edit keeps the saved answer.
    for (const edit of patch.edits) {
      await tx.attemptAnswer.upsert({
        where: {
          attemptId_questionVersionId: {
            attemptId: attempt.id,
            questionVersionId: edit.questionId,
          },
        },
        update: {
          ...(edit.hasAnswer ? { optionId: edit.optionId, textAnswer: edit.textAnswer } : {}),
          ...(edit.hasFlag ? { flagged: edit.flagged } : {}),
          updatedAt: now,
        },
        create: {
          attemptId: attempt.id,
          familyId: attempt.familyId,
          paperVersionId: attempt.paperVersionId,
          questionVersionId: edit.questionId,
          optionId: edit.hasAnswer ? edit.optionId : null,
          textAnswer: edit.hasAnswer ? edit.textAnswer : null,
          flagged: edit.hasFlag ? edit.flagged : false,
          updatedAt: now,
        },
        select: { questionVersionId: true },
      });
    }

    // The first save of a nonblank answer in this attempt is a qualifying study answer (OQ-09.01).
    const answeredIds = patch.edits
      .filter((edit) => edit.hasAnswer && (edit.optionId != null || (edit.textAnswer?.trim().length ?? 0) > 0))
      .map((edit) => edit.questionId);
    if (answeredIds.length > 0) {
      await tx.attemptAnswer.updateMany({
        where: { attemptId: attempt.id, questionVersionId: { in: answeredIds }, firstAnsweredAt: null },
        data: { firstAnsweredAt: now },
      });
    }

    const updated = await tx.attempt.update({
      where: { id: attempt.id },
      data: {
        revision: { increment: 1 },
        ...(positionChanged ? { currentQuestionId: patch.currentQuestionId } : {}),
      },
      select: attemptSelect,
    });

    return { ok: true, snapshot: await buildAttemptSnapshot(tx, updated, now) };
  });

  if (!outcome.ok) {
    throw new ApiProblem(409, "ATTEMPT_FINALIZED", { current: outcome.finalized });
  }
  return outcome.snapshot;
}
