"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import type { Locale } from "@/lib/messages";
import { paperMessages } from "@/lib/paper-messages";
import {
  formatPaperTitle,
  formatPoints,
  isAnswerPresent,
  timedModesEnabled,
  topicLabel,
  type AttemptActivityResponse,
  type AttemptActivityState,
  type AttemptAnswerValue,
  type AttemptHintStep,
  type AttemptMediaRef,
  type AttemptReadResponse,
  type AttemptSnapshot,
  type SubmissionReceipt,
} from "@/lib/paper-types";
import { LanguageSwitch } from "./branding";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";
import { FieldError, RecoveryNotice } from "./ui-states";

type SaveState = "saved" | "saving" | "unsaved";
type SaveIssue = "offline" | "failed" | "stale" | null;
type SubmitPhase = "idle" | "saving" | "submitting" | "checking" | "retry";

type CommittedState = {
  revision: number;
  currentQuestionId: string | null;
  answers: Record<string, AttemptAnswerValue>;
  flags: Record<string, boolean>;
};

function answersFromSnapshot(snapshot: AttemptSnapshot): Record<string, AttemptAnswerValue> {
  return Object.fromEntries(snapshot.questions.map((q) => [q.questionId, q.answer]));
}

function flagsFromSnapshot(snapshot: AttemptSnapshot): Record<string, boolean> {
  return Object.fromEntries(snapshot.questions.map((q) => [q.questionId, q.flagged]));
}

function committedFromSnapshot(snapshot: AttemptSnapshot): CommittedState {
  return {
    revision: snapshot.revision,
    currentQuestionId: snapshot.currentQuestionId,
    answers: answersFromSnapshot(snapshot),
    flags: flagsFromSnapshot(snapshot),
  };
}

function sameAnswer(left: AttemptAnswerValue | undefined, right: AttemptAnswerValue | undefined): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === null || b === null) return a === b;
  if ("optionId" in a && "optionId" in b) return a.optionId === b.optionId;
  if ("text" in a && "text" in b) return a.text === b.text;
  return false;
}

function serializeAnswer(answer: AttemptAnswerValue | undefined): string {
  if (!answer) return "null";
  return "optionId" in answer ? `opt:${answer.optionId}` : `txt:${answer.text}`;
}

function currentTimeMs(): number {
  return Date.now();
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function AttemptMediaImage({
  attemptId,
  media,
  fallbackAlt,
  compact = false,
}: {
  attemptId: string;
  media: AttemptMediaRef;
  fallbackAlt: string;
  compact?: boolean;
}) {
  const { locale, m } = usePreview();
  const pm = paperMessages[locale];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  const src = `/api/media/${media.mediaId}?attemptId=${encodeURIComponent(attemptId)}${retrySeq > 0 ? `&r=${retrySeq}` : ""}`;

  if (failedSrc === src) {
    const description = media.altText ?? (media.essential ? pm.essentialFigureHint : undefined);
    return (
      <RecoveryNotice
        title={m.missingFigure}
        description={description}
        retry={{
          label: m.retryFigure,
          run: () => {
            setFailedSrc(null);
            setRetrySeq((prev) => prev + 1);
          },
        }}
      />
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={compact ? "choice-media-img" : "question-figure-img"}
      src={src}
      alt={media.altText ?? fallbackAlt}
      width={media.width ?? undefined}
      height={media.height ?? undefined}
      onError={() => setFailedSrc(src)}
    />
  );
}

function localizeFieldError(code: string, locale: Locale): string {
  const pm = paperMessages[locale];
  if (code === "ANSWER_TOO_LONG") return pm.answerTooLong;
  return pm.answerInvalid;
}

export function AttemptWorkspace({ initialSnapshot }: { initialSnapshot: AttemptSnapshot }) {
  const { locale, m } = usePreview();
  const pm = paperMessages[locale];

  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [answers, setAnswers] = useState<Record<string, AttemptAnswerValue>>(() => answersFromSnapshot(initialSnapshot));
  const [flags, setFlags] = useState<Record<string, boolean>>(() => flagsFromSnapshot(initialSnapshot));
  const [currentQuestionId, setCurrentQuestionId] = useState<string>(
    () => initialSnapshot.currentQuestionId ?? initialSnapshot.questions[0]?.questionId ?? "",
  );
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveIssue, setSaveIssue] = useState<SaveIssue>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [finalizedNotice, setFinalizedNotice] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveBlocked, setLeaveBlocked] = useState(false);
  const [submitPhase, setSubmitPhase] = useState<SubmitPhase>("idle");
  const [submitConfirmed, setSubmitConfirmed] = useState(false);
  const [submitDialogError, setSubmitDialogError] = useState<string | null>(null);
  const router = useRouter();

  const [translationOpen, setTranslationOpen] = useState(true);
  const [hintStepIndex, setHintStepIndex] = useState<number | null>(null);
  const [hintAudioFailed, setHintAudioFailed] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [displayElapsedSeconds, setDisplayElapsedSeconds] = useState(initialSnapshot.activeDurationSeconds);
  const [displayRemainingSeconds, setDisplayRemainingSeconds] = useState<number | null>(() => (
    initialSnapshot.mode === "MOCK" && initialSnapshot.deadlineAt
      ? Math.max(0, Math.ceil((Date.parse(initialSnapshot.deadlineAt) - Date.parse(initialSnapshot.serverNow)) / 1000))
      : null
  ));

  const breakDialogRef = useRef<HTMLDialogElement>(null);
  const summaryDialogRef = useRef<HTMLDialogElement>(null);
  const confirmSubmitRef = useRef<HTMLButtonElement>(null);
  const questionHeadingRef = useRef<HTMLHeadingElement>(null);

  const clientSessionIdRef = useRef<string>("");
  const activitySeqRef = useRef(0);
  const clockOffsetMsRef = useRef<number | null>(null);
  const serverActiveSecondsRef = useRef(initialSnapshot.activeDurationSeconds);
  const activeAnchorMsRef = useRef(0);
  const isPausedRef = useRef(false);
  const expiryCheckInFlightRef = useRef(false);

  const committedRef = useRef<CommittedState>(committedFromSnapshot(initialSnapshot));
  const draftRef = useRef({
    currentQuestionId: initialSnapshot.currentQuestionId ?? initialSnapshot.questions[0]?.questionId ?? "",
    answers: answersFromSnapshot(initialSnapshot),
    flags: flagsFromSnapshot(initialSnapshot),
  });
  const rejectedAnswersRef = useRef<Map<string, string>>(new Map());
  const staleSnapshotRef = useRef<AttemptSnapshot | null>(null);
  const textTimerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  // Mirrors of state read by long-lived callbacks (timers, window listeners, the save loop),
  // which would otherwise see the values from the render that created them.
  const saveIssueRef = useRef<SaveIssue>(null);
  const finalizedRef = useRef(false);

  function updateSaveIssue(next: SaveIssue) {
    saveIssueRef.current = next;
    setSaveIssue(next);
  }

  function markFinalized(resultUrl = `/attempts/${snapshot.attemptId}/result`) {
    finalizedRef.current = true;
    setFinalizedNotice(true);
    router.replace(resultUrl);
  }

  function syncClock(serverNowIso: string, activeSeconds?: number) {
    const now = currentTimeMs();
    const parsed = Date.parse(serverNowIso);
    if (!Number.isNaN(parsed)) {
      clockOffsetMsRef.current = parsed - now;
    }
    if (activeSeconds !== undefined) {
      serverActiveSecondsRef.current = activeSeconds;
      activeAnchorMsRef.current = now;
      setDisplayElapsedSeconds(activeSeconds);
    }
  }

  function sendActivity(
    state: AttemptActivityState,
    questionId?: string,
    options?: { keepalive?: boolean },
  ) {
    if (finalizedRef.current) return;
    const qId = questionId ?? draftRef.current.currentQuestionId;
    if (!qId) return;
    if (!clientSessionIdRef.current && typeof crypto !== "undefined") {
      clientSessionIdRef.current = crypto.randomUUID();
    }
    if (!clientSessionIdRef.current) return;

    const sequence = ++activitySeqRef.current;
    const payload = {
      clientSessionId: clientSessionIdRef.current,
      sequence,
      questionId: qId,
      state,
    };

    if (options?.keepalive) {
      void fetch(`/api/attempts/${snapshot.attemptId}/activity`, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
      return;
    }

    void mutate<AttemptActivityResponse>(
      `/api/attempts/${snapshot.attemptId}/activity`,
      payload,
      { method: "POST" },
    )
      .then((res) => {
        syncClock(res.serverNow, res.activeDurationSeconds);
      })
      .catch((error: unknown) => {
        if (recoverFamilyAccess(error)) return;
        if (error instanceof ClientApiError && error.code === "ATTEMPT_FINALIZED") {
          const url = error.current && typeof error.current === "object" && "resultUrl" in error.current
            && typeof (error.current as { resultUrl?: unknown }).resultUrl === "string"
            ? (error.current as { resultUrl: string }).resultUrl
            : undefined;
          markFinalized(url);
        }
      });
  }

  function openPauseDialog() {
    isPausedRef.current = true;
    setIsPaused(true);
    sendActivity("PAUSED");
    breakDialogRef.current?.showModal();
  }
  const flightRef = useRef<Promise<void> | null>(null);
  const rerunAfterFlightRef = useRef(false);
  const editGenRef = useRef(0);
  const activeSpeechRef = useRef<SpeechSynthesisUtterance | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);

  function stopHintAudio() {
    setHintAudioFailed(false);
    if (activeSpeechRef.current && typeof window !== "undefined" && "speechSynthesis" in window) {
      activeSpeechRef.current = null;
      window.speechSynthesis.cancel();
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.src = "";
      activeAudioRef.current = null;
    }
  }

  useEffect(() => {
    // Some browsers load voices lazily; asking early avoids missing a matching voice on first use.
    window.speechSynthesis?.getVoices();
    return () => {
      if (textTimerRef.current !== null) window.clearTimeout(textTimerRef.current);
      stopHintAudio();
    };
  }, []);

  function computePendingDiff() {
    const base = committedRef.current;
    const draft = draftRef.current;
    const edits: { questionId: string; answer?: AttemptAnswerValue; flagged?: boolean }[] = [];

    for (const q of snapshot.questions) {
      const qId = q.questionId;
      const draftAns = draft.answers[qId] ?? null;
      const baseAns = base.answers[qId] ?? null;
      const rejectedSig = rejectedAnswersRef.current.get(qId);
      const ansChanged = !sameAnswer(draftAns, baseAns) && serializeAnswer(draftAns) !== rejectedSig;

      const draftFlag = Boolean(draft.flags[qId]);
      const baseFlag = Boolean(base.flags[qId]);
      const flagChanged = draftFlag !== baseFlag;

      if (ansChanged || flagChanged) {
        edits.push({
          questionId: qId,
          ...(ansChanged ? { answer: draftAns } : {}),
          ...(flagChanged ? { flagged: draftFlag } : {}),
        });
      }
    }

    const currentQuestionChanged = Boolean(
      draft.currentQuestionId && draft.currentQuestionId !== base.currentQuestionId,
    );

    return {
      hasChanges: currentQuestionChanged || edits.length > 0,
      currentQuestionId: currentQuestionChanged ? draft.currentQuestionId : undefined,
      edits,
    };
  }

  function flushSaves(): Promise<void> {
    if (flightRef.current) {
      rerunAfterFlightRef.current = true;
      return flightRef.current;
    }
    const run = runSaveLoop().finally(() => {
      if (flightRef.current === run) flightRef.current = null;
    });
    flightRef.current = run;
    return run;
  }

  /** Sends pending edits now and waits for acknowledgement. Resolves true when nothing remains unsaved. */
  async function settleSaves(): Promise<boolean> {
    if (textTimerRef.current !== null) {
      window.clearTimeout(textTimerRef.current);
      textTimerRef.current = null;
    }
    for (let round = 0; round < 2; round += 1) {
      if (!flightRef.current && !computePendingDiff().hasChanges) break;
      await flushSaves();
    }
    return !flightRef.current && !computePendingDiff().hasChanges;
  }

  async function leaveAttempt() {
    if (leaving) return;
    setLeaving(true);
    if (!isPausedRef.current) {
      sendActivity("HIDDEN", undefined, { keepalive: true });
    }
    const saved = await settleSaves();
    if (saved) {
      router.push(`/learn/${snapshot.learnerId}`);
      return;
    }
    setLeaving(false);
    setLeaveBlocked(true);
    if (!breakDialogRef.current?.open) breakDialogRef.current?.showModal();
  }

  async function confirmSubmission() {
    if (submitPhase === "submitting" || submitPhase === "checking") return;
    setSubmitConfirmed(true);
    setSubmitDialogError(null);

    if (rejectedAnswersRef.current.size > 0 || Object.keys(fieldErrors).length > 0) {
      setSubmitDialogError(pm.submitFixInvalidAnswers);
      return;
    }
    if (saveIssueRef.current === "stale") {
      return;
    }

    setSubmitPhase("saving");
    const saved = await settleSaves();
    if (finalizedRef.current) return;
    if (!saved || saveIssueRef.current !== null || rejectedAnswersRef.current.size > 0) {
      setSubmitPhase("idle");
      if (rejectedAnswersRef.current.size > 0) {
        setSubmitDialogError(pm.submitFixInvalidAnswers);
      }
      return;
    }

    setSubmitPhase("submitting");
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const receipt = await mutate<SubmissionReceipt>(
        `/api/attempts/${snapshot.attemptId}/submit`,
        { revision: committedRef.current.revision },
        { method: "POST", signal: controller.signal },
      );
      window.clearTimeout(timeoutId);
      finalizedRef.current = true;
      summaryDialogRef.current?.close();
      router.replace(receipt.resultUrl);
      return;
    } catch (error) {
      window.clearTimeout(timeoutId);
      if (recoverFamilyAccess(error)) return;

      if (error instanceof ClientApiError && error.code === "ATTEMPT_REVISION_STALE") {
        if (error.current && typeof error.current === "object" && "questions" in error.current) {
          staleSnapshotRef.current = error.current as AttemptSnapshot;
        }
        setSaveState("unsaved");
        updateSaveIssue("stale");
        setSubmitPhase("idle");
        return;
      }

      // Timeout, network drop, or temporary error: check attempt status before offering retry (AC-68/AC-69).
      setSubmitPhase("checking");
      try {
        const latest = await readApi<AttemptReadResponse>(`/api/attempts/${snapshot.attemptId}`);
        if (latest.status !== "IN_PROGRESS") {
          finalizedRef.current = true;
          summaryDialogRef.current?.close();
          router.replace(latest.resultUrl);
          return;
        }
        if (latest.revision !== committedRef.current.revision) {
          staleSnapshotRef.current = latest;
          setSaveState("unsaved");
          updateSaveIssue("stale");
          setSubmitPhase("idle");
          return;
        }
        setSubmitConfirmed(false);
        setSubmitPhase("retry");
        requestAnimationFrame(() => confirmSubmitRef.current?.focus());
      } catch (checkError) {
        if (recoverFamilyAccess(checkError)) return;
        setSubmitConfirmed(false);
        setSubmitPhase("retry");
        requestAnimationFrame(() => confirmSubmitRef.current?.focus());
      }
    }
  }

  async function runSaveLoop() {
    if (savingRef.current) {
      rerunAfterFlightRef.current = true;
      return;
    }
    if (finalizedRef.current) return;

    const initialDiff = computePendingDiff();
    if (!initialDiff.hasChanges) {
      if (rejectedAnswersRef.current.size === 0 && !saveIssueRef.current) setSaveState("saved");
      return;
    }

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSaveState("unsaved");
      if (saveIssueRef.current !== "stale") updateSaveIssue("offline");
      return;
    }

    savingRef.current = true;
    try {
      while (true) {
        rerunAfterFlightRef.current = false;
        const diff = computePendingDiff();
        if (!diff.hasChanges) {
          setSaveState(rejectedAnswersRef.current.size > 0 ? "unsaved" : "saved");
          updateSaveIssue(null);
          break;
        }
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          setSaveState("unsaved");
          updateSaveIssue("offline");
          break;
        }

        const sentGen = editGenRef.current;
        const sentEdits = diff.edits;
        setSaveState("saving");
        updateSaveIssue(null);

        try {
          const updated = await mutate<AttemptSnapshot>(
            `/api/attempts/${snapshot.attemptId}`,
            {
              revision: committedRef.current.revision,
              ...(diff.currentQuestionId ? { currentQuestionId: diff.currentQuestionId } : {}),
              ...(sentEdits.length > 0 ? { edits: sentEdits } : {}),
            },
            { method: "PATCH" },
          );

          committedRef.current = committedFromSnapshot(updated);
          setSnapshot(updated);
          syncClock(updated.serverNow, updated.activeDurationSeconds);

          if (sentEdits.length > 0) {
            setFieldErrors((prev) => {
              if (Object.keys(prev).length === 0) return prev;
              const next = { ...prev };
              for (const item of sentEdits) {
                if (Object.hasOwn(item, "answer")) delete next[item.questionId];
              }
              return next;
            });
          }

          if (editGenRef.current > sentGen || rerunAfterFlightRef.current) {
            continue;
          }

          const remaining = computePendingDiff();
          if (!remaining.hasChanges) {
            setSaveState(rejectedAnswersRef.current.size > 0 ? "unsaved" : "saved");
            updateSaveIssue(null);
            break;
          }
        } catch (error) {
          if (recoverFamilyAccess(error)) return;

          if (error instanceof ClientApiError) {
            if (error.code === "ATTEMPT_REVISION_STALE") {
              if (error.current && typeof error.current === "object" && "questions" in error.current) {
                staleSnapshotRef.current = error.current as AttemptSnapshot;
              }
              setSaveState("unsaved");
              updateSaveIssue("stale");
              break;
            }
            if (error.code === "ATTEMPT_FINALIZED") {
              const url = error.current && typeof error.current === "object" && "resultUrl" in error.current
                && typeof (error.current as { resultUrl?: unknown }).resultUrl === "string"
                ? (error.current as { resultUrl: string }).resultUrl
                : undefined;
              markFinalized(url);
              setSaveState("saved");
              updateSaveIssue(null);
              break;
            }
            if (error.code === "INVALID_INPUT" && error.fields) {
              const mapped: Record<string, string> = {};
              for (const [fieldPath, code] of Object.entries(error.fields)) {
                const match = /^edits\.(\d+)\.answer$/.exec(fieldPath);
                if (match) {
                  const failedEdit = sentEdits[Number(match[1])];
                  if (failedEdit) {
                    mapped[failedEdit.questionId] = code;
                    rejectedAnswersRef.current.set(
                      failedEdit.questionId,
                      serializeAnswer(failedEdit.answer),
                    );
                  }
                }
              }
              setFieldErrors((prev) => ({ ...prev, ...mapped }));
              setSaveState("unsaved");
              if (Object.keys(mapped).length > 0 && sentEdits.length > Object.keys(mapped).length) {
                continue;
              }
              break;
            }
          }

          setSaveState("unsaved");
          const offlineNow = typeof navigator !== "undefined" && !navigator.onLine;
          updateSaveIssue(offlineNow ? "offline" : "failed");
          break;
        }
      }
    } finally {
      savingRef.current = false;
    }
  }

  function scheduleSave(delayMs: number) {
    if (textTimerRef.current !== null) {
      window.clearTimeout(textTimerRef.current);
      textTimerRef.current = null;
    }
    if (saveIssueRef.current === "stale") {
      setSaveState("unsaved");
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSaveState("unsaved");
      updateSaveIssue("offline");
      return;
    }
    setSaveState("saving");
    if (delayMs <= 0) {
      void flushSaves();
    } else {
      textTimerRef.current = window.setTimeout(() => {
        textTimerRef.current = null;
        void flushSaves();
      }, delayMs);
    }
  }

  useEffect(() => {
    function handleOffline() {
      if (textTimerRef.current !== null) {
        window.clearTimeout(textTimerRef.current);
        textTimerRef.current = null;
      }
      if (saveIssueRef.current === "stale") return;
      if (savingRef.current || computePendingDiff().hasChanges) {
        setSaveState("unsaved");
        updateSaveIssue("offline");
      }
    }

    function handleOnline() {
      const current = saveIssueRef.current;
      if (current === "stale" || finalizedRef.current) return;
      if (current === "offline" || computePendingDiff().hasChanges) void flushSaves();
    }

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.attemptId]);

  useEffect(() => {
    function sendPendingWithKeepalive() {
      if (savingRef.current || finalizedRef.current) return;
      const diff = computePendingDiff();
      if (!diff.hasChanges) return;
      void fetch(`/api/attempts/${snapshot.attemptId}`, {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision: committedRef.current.revision,
          ...(diff.currentQuestionId ? { currentQuestionId: diff.currentQuestionId } : {}),
          ...(diff.edits.length > 0 ? { edits: diff.edits } : {}),
        }),
      }).catch(() => undefined);
    }

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (textTimerRef.current === null && !savingRef.current && !computePendingDiff().edits.length) return;
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("pagehide", sendPendingWithKeepalive);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", sendPendingWithKeepalive);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      sendPendingWithKeepalive();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.attemptId]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (clockOffsetMsRef.current === null) {
      syncClock(snapshot.serverNow, snapshot.activeDurationSeconds);
    }
    if (document.visibilityState === "visible" && !isPausedRef.current) {
      activeAnchorMsRef.current = currentTimeMs();
      sendActivity("FOREGROUND");
    }

    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === "visible" && !isPausedRef.current && !finalizedRef.current) {
        sendActivity("FOREGROUND");
      }
    }, 15_000);

    function handleVisibilityChange() {
      if (finalizedRef.current) return;
      if (document.visibilityState === "hidden") {
        sendActivity("HIDDEN", undefined, { keepalive: true });
      } else if (document.visibilityState === "visible" && !isPausedRef.current) {
        activeAnchorMsRef.current = currentTimeMs();
        sendActivity("FOREGROUND");
      }
    }

    function handlePageHide() {
      sendActivity("HIDDEN", undefined, { keepalive: true });
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      sendActivity("HIDDEN", undefined, { keepalive: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.attemptId]);

  useEffect(() => {
    const deadlineMs = snapshot.mode === "MOCK" && snapshot.deadlineAt
      ? Date.parse(snapshot.deadlineAt)
      : null;

    const tick = window.setInterval(() => {
      if (finalizedRef.current) return;

      if (deadlineMs !== null && !Number.isNaN(deadlineMs)) {
        const offset = clockOffsetMsRef.current ?? 0;
        const remainingMs = deadlineMs - (currentTimeMs() + offset);
        const nextRemaining = Math.max(0, Math.ceil(remainingMs / 1000));
        setDisplayRemainingSeconds(nextRemaining);

        if (remainingMs <= 0 && !expiryCheckInFlightRef.current) {
          expiryCheckInFlightRef.current = true;
          void readApi<AttemptReadResponse>(`/api/attempts/${snapshot.attemptId}`)
            .then((latest) => {
              if (latest.status !== "IN_PROGRESS") {
                markFinalized(latest.resultUrl);
                return;
              }
              syncClock(latest.serverNow, latest.activeDurationSeconds);
              window.setTimeout(() => {
                expiryCheckInFlightRef.current = false;
              }, 500);
            })
            .catch((error: unknown) => {
              if (recoverFamilyAccess(error)) return;
              window.setTimeout(() => {
                expiryCheckInFlightRef.current = false;
              }, 1_500);
            });
        }
        return;
      }

      if (
        typeof document !== "undefined"
        && document.visibilityState === "visible"
        && !isPausedRef.current
      ) {
        const localExtra = activeAnchorMsRef.current > 0
          ? Math.max(0, Math.floor((currentTimeMs() - activeAnchorMsRef.current) / 1000))
          : 0;
        setDisplayElapsedSeconds(serverActiveSecondsRef.current + localExtra);
      }
    }, 500);

    return () => window.clearInterval(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.attemptId, snapshot.mode, snapshot.deadlineAt]);

  async function reloadCommittedAttempt() {
    if (textTimerRef.current !== null) {
      window.clearTimeout(textTimerRef.current);
      textTimerRef.current = null;
    }
    try {
      const latest = await readApi<AttemptReadResponse>(`/api/attempts/${snapshot.attemptId}`);
      if (latest.status !== "IN_PROGRESS") {
        markFinalized();
        updateSaveIssue(null);
        return;
      }
      applyLoadedSnapshot(latest);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (staleSnapshotRef.current) {
        applyLoadedSnapshot(staleSnapshotRef.current);
      } else {
        updateSaveIssue("failed");
      }
    }
  }

  function applyLoadedSnapshot(fresh: AttemptSnapshot) {
    staleSnapshotRef.current = null;
    rejectedAnswersRef.current.clear();
    committedRef.current = committedFromSnapshot(fresh);
    const nextAnswers = answersFromSnapshot(fresh);
    const nextFlags = flagsFromSnapshot(fresh);
    const nextQuestionId = fresh.currentQuestionId ?? fresh.questions[0]?.questionId ?? "";
    draftRef.current = {
      currentQuestionId: nextQuestionId,
      answers: nextAnswers,
      flags: nextFlags,
    };
    setSnapshot(fresh);
    syncClock(fresh.serverNow, fresh.activeDurationSeconds);
    setAnswers(nextAnswers);
    setFlags(nextFlags);
    setCurrentQuestionId(nextQuestionId);
    setFieldErrors({});
    updateSaveIssue(null);
    setSaveState("saved");
    setHintStepIndex(null);
    stopHintAudio();
  }

  function updateChoice(questionId: string, value: AttemptAnswerValue) {
    editGenRef.current += 1;
    rejectedAnswersRef.current.delete(questionId);
    const nextAnswers = { ...draftRef.current.answers, [questionId]: value };
    draftRef.current = { ...draftRef.current, answers: nextAnswers };
    setAnswers(nextAnswers);
    setFieldErrors((prev) => {
      if (!prev[questionId]) return prev;
      const copy = { ...prev };
      delete copy[questionId];
      return copy;
    });
    scheduleSave(0);
  }

  function updateText(questionId: string, rawText: string) {
    editGenRef.current += 1;
    rejectedAnswersRef.current.delete(questionId);
    const value: AttemptAnswerValue = { text: rawText };
    const nextAnswers = { ...draftRef.current.answers, [questionId]: value };
    draftRef.current = { ...draftRef.current, answers: nextAnswers };
    setAnswers(nextAnswers);
    if (fieldErrors[questionId] && [...rawText].length <= 200) {
      setFieldErrors((prev) => {
        const copy = { ...prev };
        delete copy[questionId];
        return copy;
      });
    }
    scheduleSave(500);
  }

  function toggleFlag(questionId: string) {
    editGenRef.current += 1;
    const nextValue = !draftRef.current.flags[questionId];
    const nextFlags = { ...draftRef.current.flags, [questionId]: nextValue };
    draftRef.current = { ...draftRef.current, flags: nextFlags };
    setFlags(nextFlags);
    scheduleSave(0);
  }

  function goToQuestion(nextQuestionId: string) {
    stopHintAudio();
    setHintStepIndex(null);
    if (nextQuestionId !== draftRef.current.currentQuestionId) {
      editGenRef.current += 1;
      draftRef.current = { ...draftRef.current, currentQuestionId: nextQuestionId };
      setCurrentQuestionId(nextQuestionId);
      if (typeof document !== "undefined" && document.visibilityState === "visible" && !isPausedRef.current) {
        sendActivity("FOREGROUND", nextQuestionId);
      }
    }
    scheduleSave(0);
    requestAnimationFrame(() => questionHeadingRef.current?.focus());
  }

  /** Only an explicit reveal counts toward vocabulary suggestions, not the panel opening by default. */
  function toggleTranslation() {
    const open = !translationOpen;
    setTranslationOpen(open);
    if (!open || finalizedRef.current) return;
    // Best effort: a failed count must not interrupt the paper.
    void mutate(
      `/api/attempts/${snapshot.attemptId}/translation-views`,
      { questionId: draftRef.current.currentQuestionId },
      { method: "POST", key: crypto.randomUUID() },
    ).catch((error: unknown) => {
      recoverFamilyAccess(error);
    });
  }

  function playHintStep(step: AttemptHintStep) {
    stopHintAudio();

    const playRecordingFallback = () => {
      if (!step.audioMediaId) {
        setHintAudioFailed(true);
        return;
      }
      const audio = new Audio(
        `/api/media/${step.audioMediaId}?attemptId=${encodeURIComponent(snapshot.attemptId)}`,
      );
      activeAudioRef.current = audio;
      audio.onended = () => {
        if (activeAudioRef.current === audio) activeAudioRef.current = null;
      };
      audio.onerror = () => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setHintAudioFailed(true);
        }
      };
      audio.play().catch(() => {
        if (activeAudioRef.current === audio) {
          activeAudioRef.current = null;
          setHintAudioFailed(true);
        }
      });
    };

    const langPattern = step.language === "vi" ? /^vi(?:-|$)/i : /^en(?:-|$)/i;
    const voices = typeof window !== "undefined" && "speechSynthesis" in window
      ? window.speechSynthesis.getVoices()
      : [];
    const matchingVoice = voices.find((v) => v.localService && langPattern.test(v.lang))
      ?? voices.find((v) => langPattern.test(v.lang));

    if (!matchingVoice || typeof SpeechSynthesisUtterance !== "function") {
      playRecordingFallback();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(step.text);
    utterance.voice = matchingVoice;
    utterance.lang = matchingVoice.lang;
    utterance.onend = () => {
      if (activeSpeechRef.current === utterance) activeSpeechRef.current = null;
    };
    utterance.onerror = () => {
      if (activeSpeechRef.current === utterance) {
        activeSpeechRef.current = null;
        playRecordingFallback();
      }
    };
    activeSpeechRef.current = utterance;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      activeSpeechRef.current = null;
      playRecordingFallback();
    }
  }

  if (finalizedNotice) {
    return (
      <main className="status-page">
        <RecoveryNotice
          title={pm.attemptSubmittedTitle}
          description={pm.attemptSubmittedBody}
          link={{ label: pm.viewResultAction, href: `/attempts/${snapshot.attemptId}/result` }}
        />
      </main>
    );
  }

  const questions = snapshot.questions;
  const currentIndex = Math.max(
    0,
    questions.findIndex((q) => q.questionId === currentQuestionId),
  );
  const question = questions[currentIndex];
  if (!question) {
    return (
      <main className="status-page">
        <RecoveryNotice
          title={pm.attemptNotFound}
          link={{ label: m.backToFamily, href: "/family" }}
        />
      </main>
    );
  }

  const isMock = snapshot.mode === "MOCK";
  const total = questions.length;
  const isQuestionAnswered = (qId: string) => isAnswerPresent(answers[qId] ?? null);
  const answeredCount = questions.filter((q) => isQuestionAnswered(q.questionId)).length;
  const blankNumbers = questions.filter((q) => !isQuestionAnswered(q.questionId)).map((q) => q.number);
  const flaggedNumbers = questions.filter((q) => Boolean(flags[q.questionId])).map((q) => q.number);

  const currentAnswer = answers[question.questionId] ?? null;
  const currentOptionId = currentAnswer && "optionId" in currentAnswer ? currentAnswer.optionId : "";
  const currentText = currentAnswer && "text" in currentAnswer ? currentAnswer.text : "";
  const currentErrorCode = fieldErrors[question.questionId];
  const currentErrorMessage = currentErrorCode ? localizeFieldError(currentErrorCode, locale) : undefined;

  const hasTranslation = typeof question.translation === "string" && question.translation.length > 0;
  const glossary = question.glossary ?? [];
  const hasVietnameseHelp = hasTranslation || glossary.length > 0;
  const hintsList = !isMock && snapshot.aids.practiceHintsEnabled ? question.hints : undefined;
  const activeHint = hintsList && hintStepIndex !== null ? hintsList[hintStepIndex] : undefined;

  const paperTitle = formatPaperTitle(snapshot.paper, locale);
  const sectionTitle = topicLabel(question.section, locale);

  const badgeState: SaveState = saveIssue ? "unsaved" : saveState;
  const saveLabel = badgeState === "saving"
    ? pm.savingState
    : badgeState === "unsaved"
      ? pm.unsavedState
      : pm.savedState;

  const showTimer = timedModesEnabled && (isMock ? displayRemainingSeconds !== null : snapshot.showElapsed);
  const timerDisplay = isMock
    ? formatClock(displayRemainingSeconds ?? 0)
    : formatClock(displayElapsedSeconds);

  return (
    <div className="attempt-shell">
      <a href="#question" className="skip-link">{m.skip}</a>

      <header className="attempt-header">
        <div className="attempt-heading">
          <h1>{paperTitle}</h1>
          <p>
            {isMock ? m.mock : m.practice} · {m.section} {question.sectionNumber} · {sectionTitle}
          </p>
        </div>

        <div className="attempt-header-actions">
          <span className="attempt-status" data-state={badgeState} role="status">
            {saveLabel}
          </span>

          {showTimer && (
            <div
              className="attempt-timer"
              role="timer"
              aria-label={isMock ? pm.remainingTimerLabel : pm.elapsedTimerLabel}
            >
              <Icon name="timer" />
              <span>{timerDisplay}</span>
            </div>
          )}

          <LanguageSwitch locale={locale} />

          {!isMock && (
            <button
              type="button"
              className="button button-icon"
              aria-label={m.pause}
              aria-pressed={isPaused}
              onClick={openPauseDialog}
            >
              <Icon name="pause" />
            </button>
          )}

          {isMock ? (
            <button
              type="button"
              className="button button-icon"
              aria-label={m.exit}
              onClick={() => breakDialogRef.current?.showModal()}
            >
              <Icon name="close" />
            </button>
          ) : (
            <button
              type="button"
              className="button button-icon"
              aria-label={m.exit}
              disabled={leaving}
              onClick={() => void leaveAttempt()}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      </header>

      <div
        className="attempt-progress"
        role="progressbar"
        aria-label={m.answered}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={answeredCount}
      >
        <span style={{ width: `${total > 0 ? (answeredCount / total) * 100 : 0}%` }} />
      </div>

      {saveIssue === "offline" && (
        <RecoveryNotice
          title={pm.offlineNotice}
          description={pm.offlineCloseWarning}
        />
      )}
      {saveIssue === "failed" && (
        <RecoveryNotice
          title={pm.saveFailedNotice}
          retry={{ label: pm.retrySaveAction, run: () => void flushSaves() }}
        />
      )}
      {saveIssue === "stale" && (
        <RecoveryNotice
          title={pm.staleNotice}
          retry={{ label: pm.reloadSavedAction, run: () => void reloadCommittedAttempt() }}
        />
      )}

      <main className="attempt-body">
        <div className="question-column">
          <article className="question-card card" aria-labelledby="question">
          <div className="question-header">
            <h2 id="question" tabIndex={-1} ref={questionHeadingRef}>
              {`${m.question} ${question.number}`}
            </h2>
            <span className="pill tint-paper">
              {question.type === "CHOICE" ? m.choice : m.shortText} · {formatPoints(question.points)} {m.points}
            </span>
            <div className="question-tools">
              {hasVietnameseHelp && (
                <button
                  type="button"
                  className="button button-line translation-toggle"
                  aria-expanded={translationOpen}
                  aria-controls="question-translation"
                  aria-label={m.translationToggle}
                  onClick={toggleTranslation}
                >
                  VI
                </button>
              )}
              <button
                type="button"
                className="button button-line flag-toggle"
                aria-pressed={Boolean(flags[question.questionId])}
                onClick={() => toggleFlag(question.questionId)}
              >
                <Icon name="flag" />
                {m.flag}
              </button>
            </div>
          </div>

          <p className="question-text" id="question-text" lang="en">
            {question.originalText}
          </p>

          {hasVietnameseHelp && (
            <div className="translation-panel" id="question-translation" hidden={!translationOpen}>
              {hasTranslation && (
                <p>
                  <span className="vi-label">{m.translation}:</span> <span lang="vi">{question.translation}</span>
                </p>
              )}
              {glossary.length > 0 && (
                <p className="question-glossary">
                  <span className="vi-label">{pm.glossaryHeading}</span>
                  {glossary.map((item, idx) => (
                    <span key={`${item.en}-${idx}`}>
                      {idx > 0 ? " · " : ""}
                      <span lang="en">{item.en}</span>: <span lang="vi">{item.vi}</span>
                    </span>
                  ))}
                </p>
              )}
            </div>
          )}

          {question.figures.map((figure) => (
            <figure key={`${figure.purpose}-${figure.position}-${figure.mediaId}`} className="question-figure">
              <AttemptMediaImage
                attemptId={snapshot.attemptId}
                media={figure}
                fallbackAlt={pm.figureAltFallback(figure.position)}
              />
            </figure>
          ))}

          {question.type === "CHOICE" ? (
            <div className="choice-block">
              <fieldset className="answer-options" aria-describedby="question-text">
                <legend className="visually-hidden">{m.choiceGroup}</legend>
                {question.options.map((option) => (
                  <label className="answer-option" key={option.id}>
                    <input
                      type="radio"
                      name={`question-${question.questionId}`}
                      value={option.id}
                      checked={currentOptionId === option.id}
                      onChange={() => updateChoice(question.questionId, { optionId: option.id })}
                    />
                    <span className="choice-letter">{option.id}</span>
                    {option.media ? (
                      <span className="choice-media">
                        <AttemptMediaImage
                          attemptId={snapshot.attemptId}
                          media={option.media}
                          fallbackAlt={pm.optionImageAlt(option.id)}
                          compact
                        />
                      </span>
                    ) : (
                      <span>{option.text}</span>
                    )}
                  </label>
                ))}
              </fieldset>
              {currentOptionId && (
                <button
                  type="button"
                  className="button button-line button-sm clear-choice-btn"
                  onClick={() => updateChoice(question.questionId, null)}
                >
                  {pm.clearChoice}
                </button>
              )}
              <FieldError id="choice-answer-error" message={currentErrorMessage} />
            </div>
          ) : (
            <div className="fields short-answer">
              <label className="field" htmlFor="short-answer">
                {m.yourAnswer}
              </label>
              <input
                className="input"
                id="short-answer"
                value={currentText}
                autoComplete="off"
                aria-invalid={Boolean(currentErrorMessage)}
                aria-describedby="short-answer-error"
                onChange={(event) => updateText(question.questionId, event.target.value)}
              />
              <FieldError id="short-answer-error" message={currentErrorMessage} />
            </div>
          )}

          {hintsList !== undefined && (
            <div className="hint-area">
              {hintsList.length === 0 ? (
                <p className="hint-missing">{pm.noHintsAvailable}</p>
              ) : activeHint === undefined ? (
                <button
                  type="button"
                  className="button button-hint"
                  aria-expanded={false}
                  aria-controls="attempt-hint-panel"
                  onClick={() => {
                    stopHintAudio();
                    setHintStepIndex(0);
                  }}
                >
                  <Icon name="bulb" />
                  {m.hint}
                </button>
              ) : (
                <div className="hint-panel" id="attempt-hint-panel">
                  <div className="hint-panel-head">
                    <Icon name="bulb" />
                    <span>{pm.hintStepHeading(activeHint.step, hintsList.length)}</span>
                  </div>
                  <p className="hint-panel-text" lang={activeHint.language} aria-live="polite">
                    {activeHint.text}
                  </p>
                  <div className="hint-panel-actions">
                    {hintStepIndex !== null && hintStepIndex < hintsList.length - 1 && (
                      <button
                        type="button"
                        className="button button-line button-sm"
                        onClick={() => {
                          stopHintAudio();
                          setHintStepIndex((idx) => (idx === null ? 0 : idx + 1));
                        }}
                      >
                        {pm.nextHintAction}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-sm"
                      onClick={() => playHintStep(activeHint)}
                    >
                      <Icon name="sound" />
                      {pm.listenHintAction}
                    </button>
                    <button
                      type="button"
                      className="button button-line button-sm hint-hide-btn"
                      onClick={() => {
                        stopHintAudio();
                        setHintStepIndex(null);
                      }}
                    >
                      {pm.hideHintAction}
                    </button>
                  </div>
                  {hintAudioFailed && (
                    <p className="hint-audio-status" role="status">
                      {pm.hintAudioUnavailable}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          </article>

          <div className="question-nav">
            <button
              type="button"
              className="button button-line"
              disabled={currentIndex === 0}
              onClick={() => {
                const prev = questions[currentIndex - 1];
                if (prev) goToQuestion(prev.questionId);
              }}
            >
              <Icon name="left" />
              {m.previous}
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={currentIndex >= total - 1}
              onClick={() => {
                const next = questions[currentIndex + 1];
                if (next) goToQuestion(next.questionId);
              }}
            >
              {m.next}
              <Icon name="right" />
            </button>
          </div>
        </div>

        <nav className="question-jump card" aria-label={m.questions}>
          <div className="question-jump-heading">
            <h2>{m.questions}</h2>
            <span>
              {answeredCount} / {total} {m.answered.toLocaleLowerCase(locale)}
            </span>
          </div>

          {snapshot.sections.map((sec) => {
            const secQuestions = questions.filter((q) => q.section === sec.code);
            const secAnswered = secQuestions.filter((q) => isQuestionAnswered(q.questionId)).length;
            return (
              <section className="question-set" key={sec.code}>
                <h3 className="question-set-head">
                  <span>
                    {m.section} {sec.sectionNumber} · {topicLabel(sec.code, locale)}
                  </span>
                  <span>
                    {secAnswered}/{secQuestions.length}
                  </span>
                </h3>
                <div className="question-grid">
                  {secQuestions.map((q) => {
                    const done = isQuestionAnswered(q.questionId);
                    const flagged = Boolean(flags[q.questionId]);
                    const isCurrent = q.questionId === question.questionId;
                    return (
                      <button
                        type="button"
                        key={q.questionId}
                        className="question-number"
                        aria-current={isCurrent ? "step" : undefined}
                        data-answered={done}
                        data-flagged={flagged}
                        aria-label={`${m.openQuestion} ${q.number} · ${done ? m.answered : m.unanswered}${flagged ? ` · ${m.flag}` : ""}`}
                        onClick={() => goToQuestion(q.questionId)}
                      >
                        {q.number}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          <div className="question-legend">
            <span>
              <i className="tint-leaf" />
              {m.answered}
            </span>
            <span>
              <i />
              {m.unanswered}
            </span>
            <span>
              <i className="flag-dot" />
              {m.flag}
            </span>
          </div>
        </nav>
      </main>

      <footer className="attempt-footer">
        <div>
          <p>{m.encouragement}</p>
          <button
            type="button"
            className="button button-sun"
            onClick={() => {
              setSubmitDialogError(null);
              summaryDialogRef.current?.showModal();
            }}
          >
            {pm.submitAction}
          </button>
        </div>
      </footer>

      <dialog
        ref={breakDialogRef}
        className="modal"
        aria-labelledby="break-title"
        onClose={() => {
          setLeaveBlocked(false);
          if (!isMock && isPausedRef.current) {
            isPausedRef.current = false;
            setIsPaused(false);
            activeAnchorMsRef.current = currentTimeMs();
            if (!finalizedRef.current && typeof document !== "undefined" && document.visibilityState === "visible") {
              sendActivity("FOREGROUND");
            }
          }
        }}
      >
        <h2 id="break-title">
          {leaveBlocked ? pm.leaveUnsavedTitle : isMock ? pm.leaveMockTitle : pm.pauseTitle}
        </h2>
        <p>{leaveBlocked ? pm.leaveUnsavedBody : isMock ? pm.leaveMockBody : pm.pauseBody}</p>
        <div className="modal-actions">
          {leaveBlocked ? (
            <button
              type="button"
              className="button button-line"
              onClick={() => router.push(`/learn/${snapshot.learnerId}`)}
            >
              {pm.leaveAnywayAction}
            </button>
          ) : (
            <button
              type="button"
              className="button button-line"
              disabled={leaving}
              onClick={() => void leaveAttempt()}
            >
              {leaving ? pm.savingState : pm.backToHome}
            </button>
          )}
          <button
            type="button"
            className="button button-primary"
            onClick={() => breakDialogRef.current?.close()}
          >
            {m.continue}
          </button>
        </div>
      </dialog>

      <dialog
        ref={summaryDialogRef}
        className="modal submit-dialog"
        aria-labelledby="summary-title"
        onCancel={(event) => {
          if (submitPhase === "submitting" || submitPhase === "checking" || submitPhase === "saving") {
            event.preventDefault();
          }
        }}
        onClose={() => {
          setSubmitConfirmed(false);
          setSubmitDialogError(null);
          if (submitPhase !== "retry") setSubmitPhase("idle");
        }}
      >
        <h2 id="summary-title">{pm.submitDialogTitle}</h2>
        <dl className="review-summary">
          <div className="tint-leaf">
            <dt>{pm.summaryAnswered}</dt>
            <dd>{answeredCount}</dd>
          </div>
          <div className="tint-sun">
            <dt>{pm.summaryBlank}</dt>
            <dd>{blankNumbers.length}</dd>
          </div>
          <div className="tint-berry">
            <dt>{pm.summaryFlagged}</dt>
            <dd>{flaggedNumbers.length}</dd>
          </div>
        </dl>
        <p>
          {blankNumbers.length > 0
            ? pm.summaryBlankList(blankNumbers.join(", "))
            : pm.summaryAllAnswered}
          {flaggedNumbers.length > 0 ? ` ${pm.summaryFlaggedList(flaggedNumbers.join(", "))}` : ""}
        </p>

        {(() => {
          const busy = submitPhase === "saving" || submitPhase === "submitting" || submitPhase === "checking";
          let statusText = "";
          if (submitPhase === "checking") {
            statusText = pm.submitCheckingStatus;
          } else if (submitPhase === "submitting") {
            statusText = pm.submitSubmitting;
          } else if (submitPhase === "saving") {
            statusText = pm.submitSavingPending;
          } else if (submitDialogError) {
            statusText = submitDialogError;
          } else if (submitConfirmed && saveIssue === "offline") {
            statusText = `${pm.offlineNotice} ${pm.offlineCloseWarning}`;
          } else if (submitConfirmed && saveIssue === "failed") {
            statusText = pm.saveFailedNotice;
          } else if (submitConfirmed && saveIssue === "stale") {
            statusText = pm.staleNotice;
          } else if (submitPhase === "retry") {
            statusText = pm.submitStillOpen;
          }

          const showRetrySave = submitConfirmed && saveIssue === "failed" && !busy;
          const showReloadSaved = submitConfirmed && saveIssue === "stale" && !busy;

          return (
            <>
              {statusText && (
                <p className="submit-status" role="status" aria-live="polite">
                  {statusText}
                </p>
              )}
              {(showRetrySave || showReloadSaved) && (
                <div className="submit-recovery">
                  {showRetrySave && (
                    <button
                      type="button"
                      className="button button-line"
                      onClick={() => void confirmSubmission()}
                    >
                      {pm.retrySaveAction}
                    </button>
                  )}
                  {showReloadSaved && (
                    <button
                      type="button"
                      className="button button-line"
                      onClick={() => {
                        summaryDialogRef.current?.close();
                        void reloadCommittedAttempt();
                      }}
                    >
                      {pm.reloadSavedAction}
                    </button>
                  )}
                </div>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="button button-line"
                  disabled={busy}
                  onClick={() => summaryDialogRef.current?.close()}
                >
                  {pm.returnToQuestions}
                </button>
                <button
                  ref={confirmSubmitRef}
                  type="button"
                  className="button button-primary"
                  disabled={busy || (submitConfirmed && saveIssue !== null)}
                  onClick={() => void confirmSubmission()}
                >
                  {submitPhase === "retry" ? pm.retrySubmitAction : pm.submitAction}
                </button>
              </div>
            </>
          );
        })()}
      </dialog>
    </div>
  );
}
