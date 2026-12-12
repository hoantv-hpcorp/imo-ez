"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { aidMessages } from "@/lib/aid-messages";
import { paperMessages } from "@/lib/paper-messages";
import { retryMessages } from "@/lib/retry-messages";
import {
  formatPaperTitle,
  formatPoints,
  topicLabel,
  type AcceptedAnswerAddResponse,
  type AcceptedAnswerEntry,
  type AcceptedAnswerRemoveResponse,
  type AidAction,
  type AttemptChoiceOption,
  type OverrideVerdictValue,
  type ParentNoteSummary,
  type RetryAssignmentResponse,
  type ReviewQuestion,
  type ReviewSnapshot,
  type SystemVerdictValue,
} from "@/lib/paper-types";
import { Icon } from "./icons";
import { LearningAidPanel } from "./learning-aid-panel";
import { WorkspaceShell } from "./learning-shell";
import { usePreview, type Learner } from "./preview-context";
import { useReviewChangeSequence } from "./use-review-change-sequence";

type ReviewFilter = "all" | "needed" | "flagged" | "overrides";

type DraftOverride = {
  verdict: OverrideVerdictValue;
  reason: string;
};

type DraftMap = Record<string, DraftOverride>;

function parseCents(decimalText: string): number {
  const trimmed = decimalText.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ""] = unsigned.split(".");
  const value = Number.parseInt(whole || "0", 10) * 100
    + Number.parseInt(fraction.padEnd(2, "0").slice(0, 2), 10);
  return negative ? -value : value;
}

function formatCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, "0");
  return formatPoints(`${negative ? "-" : ""}${whole}.${fraction}`);
}

function normalizeText(value: string): string {
  return value.trim().normalize("NFC").toLowerCase();
}

function draftFromSnapshot(snapshot: ReviewSnapshot): DraftMap {
  const map: DraftMap = {};
  for (const question of snapshot.questions) {
    if (question.override) {
      map[question.questionId] = {
        verdict: question.override.verdict,
        reason: question.override.reason ?? "",
      };
    }
  }
  return map;
}

function serializeDraft(draft: DraftMap): string {
  return JSON.stringify(
    Object.keys(draft)
      .sort()
      .map((questionId) => [questionId, draft[questionId].verdict, draft[questionId].reason.trim()]),
  );
}

function formatOptionDisplay(optionId: string, options: AttemptChoiceOption[]): string {
  const index = options.findIndex((opt) => opt.id === optionId);
  if (index < 0) return optionId;
  const opt = options[index];
  const letter = String.fromCharCode(65 + index);
  if (opt.text?.trim()) return `${letter}. ${opt.text.trim()}`;
  return letter;
}

function formatSubmittedTimestamp(iso: string, locale: "vi" | "en"): string {
  try {
    const date = new Date(iso);
    return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
    }).format(date);
  } catch {
    return iso;
  }
}

function ReviewFigure({
  attemptId,
  mediaId,
  altText,
  position,
  width,
  height,
  fallbackAlt,
  retryLabel,
}: {
  attemptId: string;
  mediaId: string;
  altText: string | null;
  position: number;
  width: number | null;
  height: number | null;
  fallbackAlt: string;
  retryLabel: string;
}) {
  const [attemptCount, setAttemptCount] = useState(0);
  const [failed, setFailed] = useState(false);
  const src = `/api/media/${mediaId}?attemptId=${encodeURIComponent(attemptId)}${attemptCount > 0 ? `&r=${attemptCount}` : ""}`;

  if (failed) {
    return (
      <div className="review-figure-fallback" role="status">
        <p>{altText?.trim() || fallbackAlt}</p>
        <button
          type="button"
          className="button button-line button-sm"
          onClick={() => {
            setFailed(false);
            setAttemptCount((count) => count + 1);
          }}
        >
          {retryLabel}
        </button>
      </div>
    );
  }

  return (
    <figure className="review-figure">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={altText?.trim() || fallbackAlt}
        width={width ?? undefined}
        height={height ?? undefined}
        loading="lazy"
        onError={() => setFailed(true)}
        data-position={position}
      />
    </figure>
  );
}

export function ParentReview({ initialSnapshot }: { initialSnapshot: ReviewSnapshot }) {
  const router = useRouter();
  const { locale, learners } = usePreview();
  const pm = paperMessages[locale];
  const rm = retryMessages[locale];
  const am = aidMessages[locale];

  const [snapshot, setSnapshot] = useState<ReviewSnapshot>(initialSnapshot);
  const [draft, setDraft] = useState<DraftMap>(() => draftFromSnapshot(initialSnapshot));
  const [filter, setFilter] = useState<ReviewFilter>(() => {
    const hasNeeded = initialSnapshot.questions.some((q) => q.effectiveVerdict !== "CORRECT");
    return hasNeeded ? "needed" : "all";
  });
  const [openIds, setOpenIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    let opened = 0;
    for (const q of initialSnapshot.questions) {
      if (q.effectiveVerdict !== "CORRECT" && opened < 2) {
        initial[q.questionId] = true;
        opened += 1;
      }
    }
    if (opened === 0 && initialSnapshot.questions[0]) {
      initial[initialSnapshot.questions[0].questionId] = true;
    }
    return initial;
  });

  // A requested panel is present in this map; the value says whether it is shown.
  const [aidPanels, setAidPanels] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [staleSnapshot, setStaleSnapshot] = useState<ReviewSnapshot | null>(null);
  const [reasonErrors, setReasonErrors] = useState<Record<string, string>>({});
  const [pendingLeaveHref, setPendingLeaveHref] = useState<string | null>(null);

  const [acceptedInputs, setAcceptedInputs] = useState<Record<string, string>>({});
  const [acceptedBusy, setAcceptedBusy] = useState<Record<string, boolean>>({});
  const [acceptedStatus, setAcceptedStatus] = useState<Record<string, { text: string; tone: "ok" | "error" }>>({});

  const [assignBusy, setAssignBusy] = useState<Record<string, boolean>>({});
  const [assignErrors, setAssignErrors] = useState<Record<string, boolean>>({});
  const [noteText, setNoteText] = useState(initialSnapshot.note?.text ?? "");
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteStatus, setNoteStatus] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const noteKeyRef = useRef<{ text: string; key: string } | null>(null);
  const assignKeyRef = useRef<Record<string, string>>({});

  const saveKeyRef = useRef<string | null>(null);
  const reasonRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const committedSerialized = useMemo(
    () => serializeDraft(draftFromSnapshot(snapshot)),
    [snapshot],
  );
  const draftSerialized = useMemo(() => serializeDraft(draft), [draft]);
  const dirty = committedSerialized !== draftSerialized;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const shellLearner: Learner = useMemo(() => {
    const match = learners.find((item) => item.id === snapshot.learner.id);
    if (match) return match;
    return {
      id: snapshot.learner.id,
      name: snapshot.learner.nickname,
      grade: snapshot.learner.grade,
      avatar: "🦊",
      tone: "leaf",
      status: "",
    };
  }, [learners, snapshot.learner]);

  const preview = useMemo(() => {
    let effectiveCents = 0;
    const systemCents = parseCents(snapshot.systemPoints);
    let neededCount = 0;
    let flaggedCount = 0;
    let overrideCount = 0;
    const topicMap = new Map<string, { topic: string; correctCount: number; totalCount: number }>();
    const verdictByQuestion = new Map<string, SystemVerdictValue>();

    for (const q of snapshot.questions) {
      const override = draft[q.questionId];
      const maxCents = parseCents(q.points);
      const effectiveVerdict: SystemVerdictValue = override ? override.verdict : q.systemVerdict;
      const questionPointsCents = override
        ? (override.verdict === "CORRECT" ? maxCents : 0)
        : parseCents(q.systemPoints);

      effectiveCents += questionPointsCents;
      verdictByQuestion.set(q.questionId, effectiveVerdict);
      if (effectiveVerdict !== "CORRECT") neededCount += 1;
      if (q.flagged) flaggedCount += 1;
      if (override) overrideCount += 1;

      const existing = topicMap.get(q.topic);
      if (existing) {
        existing.totalCount += 1;
        if (effectiveVerdict === "CORRECT") existing.correctCount += 1;
      } else {
        topicMap.set(q.topic, {
          topic: q.topic,
          correctCount: effectiveVerdict === "CORRECT" ? 1 : 0,
          totalCount: 1,
        });
      }
    }

    return {
      effectiveCents,
      deltaCents: effectiveCents - systemCents,
      neededCount,
      flaggedCount,
      overrideCount,
      topics: [...topicMap.values()],
      verdictByQuestion,
    };
  }, [draft, snapshot.questions, snapshot.systemPoints]);

  const shown = useReviewChangeSequence(preview);
  const { leaving, play: playChange, reset: resetChange } = shown;

  const filteredQuestions = useMemo(() => {
    return snapshot.questions.filter((q) => {
      if (leaving.includes(q.questionId)) return true;
      const effectiveVerdict = preview.verdictByQuestion.get(q.questionId) ?? q.effectiveVerdict;
      if (filter === "needed") return effectiveVerdict !== "CORRECT";
      if (filter === "flagged") return q.flagged;
      if (filter === "overrides") return Boolean(draft[q.questionId]);
      return true;
    });
  }, [draft, filter, leaving, preview.verdictByQuestion, snapshot.questions]);

  const toggleOpen = useCallback((questionId: string) => {
    // Closing a row unmounts its panels, so forget them and stop any video or speech.
    setAidPanels((prev) => Object.fromEntries(
      Object.entries(prev).filter(([panel]) => !panel.endsWith(questionId)),
    ));
    setOpenIds((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  }, []);

  const setOverrideVerdict = useCallback((question: ReviewQuestion, verdict: OverrideVerdictValue) => {
    saveKeyRef.current = null;
    setSaveMessage(null);
    setSaveError(null);
    setStaleSnapshot(null);
    setReasonErrors((prev) => {
      if (!prev[question.questionId]) return prev;
      const next = { ...prev };
      delete next[question.questionId];
      return next;
    });
    setDraft((prev) => ({
      ...prev,
      [question.questionId]: {
        verdict,
        reason: prev[question.questionId]?.reason ?? question.override?.reason ?? "",
      },
    }));
  }, []);

  const clearOverride = useCallback((questionId: string) => {
    saveKeyRef.current = null;
    setSaveMessage(null);
    setSaveError(null);
    setStaleSnapshot(null);
    setReasonErrors((prev) => {
      if (!prev[questionId]) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    setDraft((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
  }, []);

  const setOverrideReason = useCallback((questionId: string, reason: string) => {
    saveKeyRef.current = null;
    setSaveMessage(null);
    setSaveError(null);
    setReasonErrors((prev) => {
      if (!prev[questionId]) return prev;
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    setDraft((prev) => {
      const current = prev[questionId];
      if (!current) return prev;
      return {
        ...prev,
        [questionId]: { ...current, reason },
      };
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (saving) return;
    const nextReasonErrors: Record<string, string> = {};
    let firstInvalidId: string | null = null;

    for (const q of snapshot.questions) {
      const entry = draft[q.questionId];
      if (!entry) continue;
      const trimmed = entry.reason.trim();
      if (q.systemVerdict === "BLANK" && entry.verdict === "CORRECT" && !trimmed) {
        nextReasonErrors[q.questionId] = pm.reviewBlankReasonRequired;
        if (!firstInvalidId) firstInvalidId = q.questionId;
      } else if ([...trimmed].length > 240) {
        nextReasonErrors[q.questionId] = pm.reviewBlankReasonTooLong;
        if (!firstInvalidId) firstInvalidId = q.questionId;
      }
    }

    if (firstInvalidId) {
      setReasonErrors(nextReasonErrors);
      setFilter("all");
      setOpenIds((prev) => ({ ...prev, [firstInvalidId]: true }));
      window.setTimeout(() => {
        reasonRefs.current[firstInvalidId]?.focus();
      }, 20);
      return;
    }

    const overrides = Object.entries(draft).map(([questionId, entry]) => ({
      questionId,
      verdict: entry.verdict,
      ...(entry.reason.trim() ? { reason: entry.reason.trim() } : {}),
    }));

    const key = saveKeyRef.current ?? `review-${snapshot.attemptId}-${snapshot.reviewRevision}-${crypto.randomUUID()}`;
    saveKeyRef.current = key;

    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setStaleSnapshot(null);

    try {
      const committed = await mutate<ReviewSnapshot>(
        `/api/attempts/${snapshot.attemptId}/review`,
        {
          reviewRevision: snapshot.reviewRevision,
          overrides,
        },
        { method: "PUT", key },
      );
      saveKeyRef.current = null;
      resetChange();
      setSnapshot(committed);
      setDraft(draftFromSnapshot(committed));
      setReasonErrors({});
      setSaveMessage(pm.reviewSavedStatus);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (error instanceof ClientApiError) {
        if (error.code === "REVIEW_REVISION_STALE") {
          saveKeyRef.current = null;
          setStaleSnapshot((error.current as ReviewSnapshot | undefined) ?? null);
          setSaveError(pm.reviewStaleStatus);
          return;
        }
        if (error.code === "INVALID_INPUT" && error.fields) {
          const mapped: Record<string, string> = {};
          for (const [field, code] of Object.entries(error.fields)) {
            const match = /^overrides\.([^.]+)\.reason$/.exec(field);
            if (match) {
              mapped[match[1]] = code === "REASON_TOO_LONG"
                ? pm.reviewBlankReasonTooLong
                : pm.reviewBlankReasonRequired;
            }
          }
          if (Object.keys(mapped).length > 0) {
            setReasonErrors(mapped);
            return;
          }
        }
      }
      setSaveError(pm.reviewSaveError);
    } finally {
      setSaving(false);
    }
  }, [draft, pm, resetChange, saving, snapshot.attemptId, snapshot.questions, snapshot.reviewRevision]);

  const handleReload = useCallback(async () => {
    setSaveError(null);
    setSaveMessage(null);
    try {
      const fresh = staleSnapshot ?? await readApi<ReviewSnapshot>(`/api/attempts/${snapshot.attemptId}/review`);
      saveKeyRef.current = null;
      resetChange();
      setSnapshot(fresh);
      setDraft(draftFromSnapshot(fresh));
      setStaleSnapshot(null);
      setReasonErrors({});
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setSaveError(pm.reviewSaveError);
    }
  }, [pm.reviewSaveError, resetChange, snapshot.attemptId, staleSnapshot]);

  const handleAssignRetry = useCallback(async (questionId: string) => {
    setAssignBusy((prev) => ({ ...prev, [questionId]: true }));
    setAssignErrors((prev) => ({ ...prev, [questionId]: false }));
    // Reuse the key while retrying the same click so a timed-out request is not repeated.
    const key = assignKeyRef.current[questionId] ?? `retry-assign-${questionId}-${crypto.randomUUID()}`;
    assignKeyRef.current[questionId] = key;
    try {
      const response = await mutate<RetryAssignmentResponse>(
        `/api/attempts/${snapshot.attemptId}/questions/${questionId}/retry-assignment`,
        {},
        { method: "POST", key },
      );
      delete assignKeyRef.current[questionId];
      setSnapshot((prev) => ({
        ...prev,
        questions: prev.questions.map((q) => q.questionId === questionId
          ? { ...q, retryAssignment: { retryItemId: response.retryItemId, dueAt: response.dueAt } }
          : q),
      }));
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setAssignErrors((prev) => ({ ...prev, [questionId]: true }));
    } finally {
      setAssignBusy((prev) => ({ ...prev, [questionId]: false }));
    }
  }, [snapshot.attemptId]);

  const handlePublishNote = useCallback(async () => {
    const text = noteText.trim();
    if (!text) {
      setNoteStatus({ text: rm.noteRequired, tone: "error" });
      return;
    }
    if ([...text].length > 240) {
      setNoteStatus({ text: rm.noteTooLong, tone: "error" });
      return;
    }
    setNoteBusy(true);
    setNoteStatus(null);
    const key = noteKeyRef.current?.text === text
      ? noteKeyRef.current.key
      : `note-${snapshot.attemptId}-${crypto.randomUUID()}`;
    noteKeyRef.current = { text, key };
    try {
      const note = await mutate<ParentNoteSummary>(
        `/api/attempts/${snapshot.attemptId}/review/notes`,
        { text },
        { method: "POST", key },
      );
      noteKeyRef.current = null;
      setNoteText(note.text);
      setSnapshot((prev) => ({ ...prev, note }));
      setNoteStatus({ text: rm.noteSaved, tone: "ok" });
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      const tooLong = error instanceof ClientApiError && error.fields?.text === "NOTE_TOO_LONG";
      setNoteStatus({ text: tooLong ? rm.noteTooLong : rm.noteFailed, tone: "error" });
    } finally {
      setNoteBusy(false);
    }
  }, [noteText, rm, snapshot.attemptId]);

  const handleAddAcceptedAnswer = useCallback(async (questionId: string, rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setAcceptedStatus((prev) => ({
        ...prev,
        [questionId]: { text: pm.reviewAcceptEmpty, tone: "error" },
      }));
      return;
    }

    setAcceptedBusy((prev) => ({ ...prev, [questionId]: true }));
    setAcceptedStatus((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });

    try {
      const response = await mutate<AcceptedAnswerAddResponse>(
        `/api/attempts/${snapshot.attemptId}/questions/${questionId}/accepted-answers`,
        { text: trimmed },
        { method: "POST", key: `acc-add-${questionId}-${crypto.randomUUID()}` },
      );

      if (response.status === "DUPLICATE_CANONICAL") {
        setAcceptedStatus((prev) => ({
          ...prev,
          [questionId]: { text: pm.reviewAcceptDuplicateCanonical, tone: "ok" },
        }));
      } else if (response.status === "DUPLICATE_EXISTING") {
        setAcceptedStatus((prev) => ({
          ...prev,
          [questionId]: { text: pm.reviewAcceptDuplicateExisting, tone: "ok" },
        }));
      } else if (response.acceptedAnswer) {
        const created: AcceptedAnswerEntry = response.acceptedAnswer;
        setSnapshot((prev) => ({
          ...prev,
          questions: prev.questions.map((q) =>
            q.questionId === questionId
              ? { ...q, acceptedAnswers: [...q.acceptedAnswers, created] }
              : q,
          ),
        }));
        setAcceptedInputs((prev) => ({ ...prev, [questionId]: "" }));
        setAcceptedStatus((prev) => ({
          ...prev,
          [questionId]: { text: pm.reviewAcceptSaved, tone: "ok" },
        }));
      }
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setAcceptedStatus((prev) => ({
        ...prev,
        [questionId]: { text: pm.reviewAcceptError, tone: "error" },
      }));
    } finally {
      setAcceptedBusy((prev) => ({ ...prev, [questionId]: false }));
    }
  }, [pm, snapshot.attemptId]);

  const handleRemoveAcceptedAnswer = useCallback(async (questionId: string, answerId: string) => {
    setAcceptedBusy((prev) => ({ ...prev, [questionId]: true }));
    try {
      await mutate<AcceptedAnswerRemoveResponse>(
        `/api/attempts/${snapshot.attemptId}/questions/${questionId}/accepted-answers/${answerId}`,
        {},
        { method: "DELETE", key: `acc-rm-${answerId}-${crypto.randomUUID()}` },
      );
      setSnapshot((prev) => ({
        ...prev,
        questions: prev.questions.map((q) =>
          q.questionId === questionId
            ? { ...q, acceptedAnswers: q.acceptedAnswers.filter((item) => item.id !== answerId) }
            : q,
        ),
      }));
      setAcceptedStatus((prev) => ({
        ...prev,
        [questionId]: { text: pm.reviewAcceptRemoved, tone: "ok" },
      }));
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setAcceptedStatus((prev) => ({
        ...prev,
        [questionId]: { text: pm.reviewAcceptError, tone: "error" },
      }));
    } finally {
      setAcceptedBusy((prev) => ({ ...prev, [questionId]: false }));
    }
  }, [pm.reviewAcceptError, pm.reviewAcceptRemoved, snapshot.attemptId]);

  const handleNavigateWithGuard = useCallback((href: string) => {
    if (!dirty) {
      router.push(href);
      return;
    }
    setPendingLeaveHref(href);
  }, [dirty, router]);

  function pillForQuestion(q: ReviewQuestion, override: DraftOverride | undefined, effective: SystemVerdictValue) {
    if (override) {
      const label = override.verdict === "CORRECT" ? pm.reviewPillCorrect : pm.reviewPillWrong;
      return {
        text: pm.reviewPillParentModified(label),
        tone: "tint-sky",
      };
    }
    if (effective === "CORRECT") {
      return { text: pm.reviewPillCorrect, tone: "tint-leaf" };
    }
    if (effective === "BLANK") {
      return { text: pm.reviewPillBlank, tone: "tint-neutral" };
    }
    return { text: pm.reviewPillRevisit, tone: "tint-berry" };
  }

  const selectFilter = (next: ReviewFilter) => {
    resetChange();
    setFilter(next);
  };

  const scoreLabel = dirty
    ? pm.reviewScorePreview
    : (snapshot.reviewRevision > 0 ? pm.reviewScoreCommitted : pm.reviewScoreProvisional);

  const deltaText = shown.deltaCents !== 0
    ? pm.reviewDeltaLabel(`${shown.deltaCents > 0 ? "+" : ""}${formatCents(shown.deltaCents)}`)
    : null;

  const subtitleParts = [
    formatPaperTitle(snapshot.paper, locale),
    snapshot.attemptNumber > 1 ? pm.reviewAttemptTag(snapshot.attemptNumber) : null,
    pm.reviewSubmittedAt(formatSubmittedTimestamp(snapshot.submittedAt, locale)),
  ].filter(Boolean);

  return (
    <WorkspaceShell mode="parent" learner={shellLearner} active="history">
      <div className="review-topbar">
        <Link
          href={snapshot.resultUrl}
          className="button button-line review-back-btn"
          aria-label={pm.reviewBackLabel}
          onClick={(event) => {
            if (!dirty) return;
            event.preventDefault();
            handleNavigateWithGuard(snapshot.resultUrl);
          }}
        >
          <Icon name="left" />
        </Link>
        <div className="review-topbar-copy">
          <h1>{pm.reviewHeading(snapshot.learner.nickname)}</h1>
          <p className="muted-copy">{subtitleParts.join(" · ")}</p>
        </div>
      </div>

      <div className="review-layout">
        <section className="review-questions-col" aria-label={pm.reviewHeading(snapshot.learner.nickname)}>
          <div className="review-filters" role="tablist" aria-label={pm.reviewFilterAll}>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "all"}
              className={`review-chip${filter === "all" ? " is-active" : ""}`}
              onClick={() => selectFilter("all")}
            >
              {pm.reviewFilterAll} · {snapshot.questions.length}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "needed"}
              className={`review-chip${filter === "needed" ? " is-active" : ""}`}
              onClick={() => selectFilter("needed")}
            >
              <span>
                {pm.reviewFilterNeeded} · <span className={`review-count${shown.flash.needed ? " is-flash" : ""}`}>{shown.neededCount}</span>
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "flagged"}
              className={`review-chip${filter === "flagged" ? " is-active" : ""}`}
              onClick={() => selectFilter("flagged")}
            >
              <Icon name="flag" />
              {pm.reviewFilterFlagged} · {preview.flaggedCount}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === "overrides"}
              className={`review-chip${filter === "overrides" ? " is-active" : ""}`}
              onClick={() => selectFilter("overrides")}
            >
              <span>
                {pm.reviewFilterOverrides} · <span className={`review-count${shown.flash.overrides ? " is-flash" : ""}`}>{shown.overrideCount}</span>
              </span>
            </button>
          </div>

          {filteredQuestions.length === 0 ? (
            <div className="card empty-card">
              <p>{pm.reviewFilterEmpty}</p>
            </div>
          ) : (
            filteredQuestions.map((q) => {
              const override = draft[q.questionId];
              const effectiveVerdict = preview.verdictByQuestion.get(q.questionId) ?? q.effectiveVerdict;
              const isOpen = Boolean(openIds[q.questionId]);
              const pill = pillForQuestion(q, override, effectiveVerdict);
              const isChanged = Boolean(override);
              const isBad = !isChanged && effectiveVerdict !== "CORRECT";
              const bodyId = `review-q-${q.number}`;

              const childAnswerDisplay = (() => {
                if (!q.answer) return pm.reviewBlankAnswer;
                if ("optionId" in q.answer) {
                  return q.answer.optionId.trim()
                    ? formatOptionDisplay(q.answer.optionId.trim(), q.options)
                    : pm.reviewBlankAnswer;
                }
                return q.answer.text.trim() ? q.answer.text : pm.reviewBlankAnswer;
              })();

              const canonicalDisplay = q.type === "CHOICE"
                ? formatOptionDisplay(q.canonicalAnswer, q.options)
                : q.canonicalAnswer;

              const rawChildText = q.type === "TEXT" && q.answer && "text" in q.answer
                ? q.answer.text.trim()
                : "";
              const childTextAlreadyAccepted = !rawChildText
                || normalizeText(rawChildText) === normalizeText(q.canonicalAnswer)
                || q.acceptedAnswers.some((item) => normalizeText(item.text) === normalizeText(rawChildText));

              const systemChoice: OverrideVerdictValue = q.systemVerdict === "CORRECT" ? "CORRECT" : "INCORRECT";
              const selectedChoice = override?.verdict ?? systemChoice;
              const changedByParent = selectedChoice !== systemChoice;
              const selectedPoints = !changedByParent
                ? q.systemPoints
                : (selectedChoice === "CORRECT" ? q.points : "0");
              // Picking the system judgement again drops the override instead of storing a copy of it.
              const chooseVerdict = (verdict: OverrideVerdictValue) => {
                if (verdict === selectedChoice) return;
                const wasCorrect = effectiveVerdict === "CORRECT";
                const willBeCorrect = verdict === "CORRECT";
                const willOverride = verdict !== systemChoice;
                const maxCents = parseCents(q.points);
                const currentCents = override ? (wasCorrect ? maxCents : 0) : parseCents(q.systemPoints);
                const nextCents = willOverride ? (willBeCorrect ? maxCents : 0) : parseCents(q.systemPoints);
                playChange({
                  questionId: q.questionId,
                  leavesList: (filter === "needed" && !wasCorrect && willBeCorrect)
                    || (filter === "overrides" && isChanged && !willOverride),
                  neededChanged: wasCorrect !== willBeCorrect,
                  overridesChanged: isChanged !== willOverride,
                  changedTopic: wasCorrect !== willBeCorrect ? q.topic : null,
                  scoreChanged: nextCents !== currentCents,
                });
                if (willOverride) setOverrideVerdict(q, verdict);
                else clearOverride(q.questionId);
              };

              const reasonError = reasonErrors[q.questionId];
              const qAcceptedStatus = acceptedStatus[q.questionId];
              const qAcceptedBusy = Boolean(acceptedBusy[q.questionId]);

              const isLeaving = leaving.includes(q.questionId);

              return (
                <div key={q.questionId} className={`review-qslot${isLeaving ? " is-leaving" : ""}`} inert={isLeaving}>
                  <div className="review-qslot-clip">
                    <article
                      className={`review-qrow${isBad ? " is-bad" : ""}${isChanged ? " is-changed" : ""}${isOpen ? " is-open" : ""}`}
                      data-question-number={q.number}
                    >
                      <button
                        type="button"
                        className="review-qrow-head"
                        aria-expanded={isOpen}
                        aria-controls={bodyId}
                        onClick={() => toggleOpen(q.questionId)}
                      >
                        <span className="review-qnum">{q.number}</span>
                        <span className={`pill ${pill.tone}`}>{pill.text}</span>
                        <span className="review-qpreview">{q.originalText}</span>
                        {q.flagged && (
                          <span className="review-flag-mark" aria-label={pm.reviewFilterFlagged}>
                            <Icon name="flag" />
                          </span>
                        )}
                        <span className="review-chev" aria-hidden="true">
                          <Icon name="down" />
                        </span>
                      </button>

                      {isOpen && (
                        <div className="review-qrow-collapse">
                          <div className="review-qrow-clip">
                            <div className="review-qrow-body" id={bodyId}>
                              <div className="review-qmeta">
                                <span className="pill tint-neutral">{topicLabel(q.topic, locale)}</span>
                                <span className="muted-copy">
                                  {formatPoints(q.points)} {pm.resultScoreUnit}
                                </span>
                              </div>

                              <p className="review-qtext" lang="en">{q.originalText}</p>

                              {q.translation && (
                                <p className="review-support-body">{q.translation}</p>
                              )}

                              {!q.translation && q.glossary.length > 0 && (
                                <div className="review-support-body">
                                  <dl>
                                    {q.glossary.map((item) => (
                                      <div key={`${item.en}-${item.vi}`}>
                                        <dt lang="en">{item.en}</dt>
                                        <dd>{item.vi}</dd>
                                      </div>
                                    ))}
                                  </dl>
                                </div>
                              )}

                              {q.figures.length > 0 && (
                                <div className="review-figures">
                                  {q.figures.map((fig) => (
                                    <ReviewFigure
                                      key={fig.mediaId}
                                      attemptId={snapshot.attemptId}
                                      mediaId={fig.mediaId}
                                      altText={fig.altText}
                                      position={fig.position}
                                      width={fig.width}
                                      height={fig.height}
                                      fallbackAlt={pm.figureAltFallback(fig.position)}
                                      retryLabel={pm.retrySaveAction}
                                    />
                                  ))}
                                </div>
                              )}

                              {q.type === "CHOICE" && q.options.length > 0 && (
                                <ul className="review-options-list">
                                  {q.options.map((opt, idx) => {
                                    const letter = String.fromCharCode(65 + idx);
                                    const isCanonical = opt.id === q.canonicalAnswer;
                                    const isChosen = Boolean(q.answer && "optionId" in q.answer && q.answer.optionId === opt.id);
                                    return (
                                      <li
                                        key={opt.id}
                                        className={`review-option-item${isCanonical ? " is-canonical" : ""}${isChosen ? " is-chosen" : ""}`}
                                      >
                                        <span className="review-option-letter">{letter}</span>
                                        <span className="review-option-content">
                                          {opt.text && <span>{opt.text}</span>}
                                          {opt.media && (
                                            <ReviewFigure
                                              attemptId={snapshot.attemptId}
                                              mediaId={opt.media.mediaId}
                                              altText={opt.media.altText}
                                              position={idx + 1}
                                              width={opt.media.width}
                                              height={opt.media.height}
                                              fallbackAlt={pm.optionImageAlt(letter)}
                                              retryLabel={pm.retrySaveAction}
                                            />
                                          )}
                                        </span>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}

                              <div className="review-answers">
                                <div className={`review-ans review-ans-child${effectiveVerdict !== "CORRECT" ? " is-bad" : ""}`}>
                                  <span className="review-ans-lbl">{pm.reviewChildAnswerLabel}</span>
                                  <strong>{childAnswerDisplay}</strong>
                                </div>
                                <div className="review-ans review-ans-right">
                                  <span className="review-ans-lbl">{pm.reviewCorrectAnswerLabel}</span>
                                  <strong>{canonicalDisplay}</strong>
                                </div>
                              </div>

                              <div className="review-grade-tools">
                                <div
                                  className="review-seg"
                                  role="group"
                                  aria-label={pm.reviewOverrideGroupLabel(q.number)}
                                >
                                  <button
                                    type="button"
                                    aria-pressed={selectedChoice === "INCORRECT"}
                                    className={selectedChoice === "INCORRECT" ? "is-wrong" : undefined}
                                    onClick={() => chooseVerdict("INCORRECT")}
                                  >
                                    {pm.reviewMarkWrong}
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={selectedChoice === "CORRECT"}
                                    className={selectedChoice === "CORRECT" ? "is-correct" : undefined}
                                    onClick={() => chooseVerdict("CORRECT")}
                                  >
                                    {pm.reviewMarkCorrect}
                                  </button>
                                </div>

                                {override && (
                                  <button
                                    type="button"
                                    className="button button-line button-sm"
                                    onClick={() => chooseVerdict(systemChoice)}
                                  >
                                    {pm.reviewRestoreSystem}
                                  </button>
                                )}

                                <span className="review-system-note">
                                  {(changedByParent ? pm.reviewChangedSummary : pm.reviewPointsSummary)(
                                    formatPoints(selectedPoints),
                                    formatPoints(q.points),
                                  )}
                                </span>

                                <div className="review-aid-actions">
                                  {(["EXPLAIN", "SOLUTION"] as AidAction[]).map((action) => {
                                    const panel = `${action}-${q.questionId}`;
                                    return (
                                      <button
                                        key={action}
                                        type="button"
                                        className={`button button-sm ${action === "EXPLAIN" ? "aid-btn-explain" : "aid-btn-solution"}`}
                                        aria-expanded={Boolean(aidPanels[panel])}
                                        aria-controls={`aid-${panel}`}
                                        onClick={() => setAidPanels((prev) => ({ ...prev, [panel]: !prev[panel] }))}
                                      >
                                        <Icon name={action === "EXPLAIN" ? "sparkle" : "book"} />
                                        {action === "EXPLAIN" ? am.explainAction : am.solutionAction}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              {(["SOLUTION", "EXPLAIN"] as AidAction[]).map((action) => {
                                const panel = `${action}-${q.questionId}`;
                                return aidPanels[panel] !== undefined && (
                                  <LearningAidPanel
                                    key={action}
                                    id={`aid-${panel}`}
                                    action={action}
                                    context={{ attemptId: snapshot.attemptId }}
                                    questionId={q.questionId}
                                    number={q.number}
                                    locale={locale}
                                    visible={aidPanels[panel]}
                                    onClose={() => setAidPanels((prev) => ({ ...prev, [panel]: false }))}
                                  />
                                );
                              })}

                              <div className="review-retry-assign">
                                <button
                                  type="button"
                                  className="button button-ghost button-sm"
                                  disabled={Boolean(assignBusy[q.questionId])}
                                  onClick={() => handleAssignRetry(q.questionId)}
                                >
                                  {rm.reviewAssignAction}
                                </button>
                                <span
                                  className={assignErrors[q.questionId] ? "field-error" : "review-retry-status"}
                                  role="status"
                                >
                                  {assignErrors[q.questionId]
                                    ? rm.reviewAssignFailed
                                    : (q.retryAssignment ? rm.reviewAssigned : "")}
                                </span>
                              </div>

                              {q.systemVerdict === "BLANK" && override?.verdict === "CORRECT" && (
                                <div className="review-reason-field">
                                  <label htmlFor={`reason-${q.questionId}`}>
                                    {pm.reviewBlankReasonLabel}
                                  </label>
                                  <input
                                    ref={(el) => {
                                      reasonRefs.current[q.questionId] = el;
                                    }}
                                    id={`reason-${q.questionId}`}
                                    type="text"
                                    className="input"
                                    maxLength={240}
                                    value={override.reason}
                                    placeholder={pm.reviewBlankReasonPlaceholder}
                                    aria-invalid={Boolean(reasonError)}
                                    onChange={(event) => setOverrideReason(q.questionId, event.target.value)}
                                  />
                                  {reasonError && (
                                    <p className="field-error" role="alert">{reasonError}</p>
                                  )}
                                </div>
                              )}

                              {snapshot.canManageAcceptedAnswers && q.type === "TEXT" && (
                                <div className="review-accept-box">
                                  {!childTextAlreadyAccepted && (
                                    <div className="review-accept-quick">
                                      <Icon name="sparkle" />
                                      <span>
                                        {pm.reviewAcceptPromptPrefix}
                                        <strong>{rawChildText}</strong>
                                        {pm.reviewAcceptPromptSuffix}
                                      </span>
                                      <button
                                        type="button"
                                        className="button button-line button-sm"
                                        disabled={qAcceptedBusy}
                                        onClick={() => handleAddAcceptedAnswer(q.questionId, rawChildText)}
                                      >
                                        {pm.reviewAcceptSaveAction}
                                      </button>
                                    </div>
                                  )}

                                  <div className="review-accept-manage">
                                    <span className="review-accept-heading">{pm.reviewAcceptHeading}</span>
                                    {q.acceptedAnswers.length > 0 && (
                                      <ul className="review-accept-list">
                                        {q.acceptedAnswers.map((item) => (
                                          <li key={item.id} className="review-accept-pill">
                                            <span>{item.text}</span>
                                            <button
                                              type="button"
                                              className="review-accept-remove"
                                              disabled={qAcceptedBusy}
                                              aria-label={`${pm.reviewAcceptRemoveAction} ${item.text}`}
                                              onClick={() => handleRemoveAcceptedAnswer(q.questionId, item.id)}
                                            >
                                              <Icon name="close" />
                                            </button>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                    <form
                                      className="review-accept-form"
                                      onSubmit={(event) => {
                                        event.preventDefault();
                                        handleAddAcceptedAnswer(q.questionId, acceptedInputs[q.questionId] ?? "");
                                      }}
                                    >
                                      <input
                                        type="text"
                                        className="input review-accept-input"
                                        maxLength={200}
                                        value={acceptedInputs[q.questionId] ?? ""}
                                        placeholder={pm.reviewAcceptPlaceholder}
                                        aria-label={pm.reviewAcceptHeading}
                                        disabled={qAcceptedBusy}
                                        onChange={(event) =>
                                          setAcceptedInputs((prev) => ({ ...prev, [q.questionId]: event.target.value }))
                                        }
                                      />
                                      <button
                                        type="submit"
                                        className="button button-line button-sm"
                                        disabled={qAcceptedBusy}
                                      >
                                        {pm.reviewAcceptAddAction}
                                      </button>
                                    </form>
                                    {qAcceptedStatus && (
                                      <p
                                        className={qAcceptedStatus.tone === "error" ? "field-error" : "review-accept-status"}
                                        role="status"
                                      >
                                        {qAcceptedStatus.text}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  </div>
                </div>
              );
            })
          )}
        </section>

        <aside className="review-aside">
          <div className="card review-score-card">
            <div className="review-score-label" id="review-score-label">{scoreLabel}</div>
            <div className="review-big-score">
              <span className={`review-big-num${shown.flash.score ? " is-flash" : ""}`} id="review-score">{formatCents(shown.effectiveCents)}</span>
              <span className="review-big-max">/ {formatPoints(snapshot.maxPoints)}</span>
              {deltaText && (
                <span className="pill tint-sky review-delta-pill">{deltaText}</span>
              )}
            </div>
            {snapshot.reviewRevision > 0 && (
              <p className="review-committed-meta">
                {pm.reviewCommittedMeta(snapshot.reviewRevision, snapshot.reviewedBy?.label ?? null)}
              </p>
            )}

            <div className="review-divider" />

            <h2 className="review-topics-heading">{pm.reviewTopicsHeading}</h2>
            <div className="review-topics">
              {shown.topics.map((topic) => {
                const ratio = topic.totalCount > 0 ? topic.correctCount / topic.totalCount : 0;
                const barTone = ratio >= 0.8
                  ? "is-green"
                  : (ratio >= 0.6 ? "is-yellow" : "is-red");
                return (
                  <div
                    key={topic.topic}
                    className={`review-topic-row${shown.flash.topics?.includes(topic.topic) ? " is-flash" : ""}`}
                  >
                    <span>{topicLabel(topic.topic, locale)}</span>
                    <strong>{topic.correctCount}/{topic.totalCount}</strong>
                    <div className={`review-topic-bar ${barTone}`} aria-hidden="true">
                      <span style={{ width: `${Math.round(ratio * 100)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card review-note-card">
            <div className="review-note-head">
              <h2 id="review-note-title">{rm.noteHeading}</h2>
              <span className="new-tag">{rm.noteNewTag}</span>
            </div>
            <textarea
              className="input review-note-input"
              aria-labelledby="review-note-title"
              maxLength={240}
              value={noteText}
              disabled={noteBusy}
              onChange={(event) => {
                setNoteText(event.target.value);
                setNoteStatus(null);
              }}
            />
            <div className="review-note-actions">
              <button
                type="button"
                className="button button-line button-sm"
                disabled={noteBusy}
                onClick={handlePublishNote}
              >
                {rm.notePublishAction}
              </button>
              <span className="review-note-count" aria-hidden="true">{rm.noteCount([...noteText.trim()].length)}</span>
            </div>
            <p className={noteStatus?.tone === "error" ? "field-error" : "review-note-status"} role="status">
              {noteStatus?.text ?? ""}
            </p>
          </div>

          <button
            type="button"
            className="button button-primary review-save-btn"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? pm.reviewSavingAction : pm.reviewSaveAction}
          </button>

          <p className="review-status-text" role="status">
            {saveError ?? (dirty ? pm.reviewDirtyStatus : (saveMessage ?? ""))}
          </p>

          {saveError === pm.reviewStaleStatus && (
            <button
              type="button"
              className="button button-line review-action-btn"
              onClick={handleReload}
            >
              {pm.reviewReloadAction}
            </button>
          )}

          <Link
            href={snapshot.resultUrl}
            className="button button-line review-action-btn"
            onClick={(event) => {
              if (!dirty) return;
              event.preventDefault();
              handleNavigateWithGuard(snapshot.resultUrl);
            }}
          >
            {pm.reviewViewChildResult}
          </Link>
        </aside>
      </div>

      {pendingLeaveHref && (
        <div className="dialog-backdrop" role="presentation">
          <div
            className="dialog-card card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-unsaved-title"
          >
            <h2 id="review-unsaved-title">{pm.reviewUnsavedTitle}</h2>
            <p className="muted-copy">{pm.reviewUnsavedBody}</p>
            <div className="dialog-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => setPendingLeaveHref(null)}
              >
                {pm.reviewStayAction}
              </button>
              <button
                type="button"
                className="button button-line"
                onClick={() => {
                  const target = pendingLeaveHref;
                  setPendingLeaveHref(null);
                  router.push(target);
                }}
              >
                {pm.reviewLeaveAction}
              </button>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
}
