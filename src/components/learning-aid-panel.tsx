"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { aidMessages } from "@/lib/aid-messages";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import type { Locale } from "@/lib/messages";
import type { AidAction, AidIntent, AidRatingResponse, AidResult, AidSection, AidVote } from "@/lib/paper-types";
import { studyTimeZone } from "@/lib/study-day";
import { Icon } from "./icons";
import { SolutionVideo } from "./solution-video";

export type AidContext = { attemptId: string } | { retrySessionId: string };

type Video = Extract<AidResult, { kind: "VIDEO" }>;
type Written = Extract<AidResult, { kind: "WRITTEN" }>;

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "slow" }
  | { kind: "error"; message: string; retry: boolean };

const slowAfterMs = 20_000;

function formatReset(iso: string | undefined, locale: Locale) {
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    day: "numeric",
    month: "numeric",
    timeZone: studyTimeZone,
  }).format(iso ? new Date(iso) : new Date());
}

// Read with voices installed on the device only, so no text leaves it (FR-22).
function speak(sections: AidSection[], onFailure: () => void) {
  const synth = window.speechSynthesis;
  const voices = synth?.getVoices().filter((voice) => voice.localService) ?? [];
  const queue = sections.map((section) => ({
    section,
    voice: voices.find((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === section.language),
  }));
  if (!synth || queue.some((item) => !item.voice)) {
    onFailure();
    return;
  }
  synth.cancel();
  for (const { section, voice } of queue) {
    const utterance = new SpeechSynthesisUtterance(section.text);
    utterance.voice = voice as SpeechSynthesisVoice;
    utterance.lang = section.language;
    utterance.onerror = (event) => {
      if (event.error !== "canceled" && event.error !== "interrupted") onFailure();
    };
    synth.speak(utterance);
  }
}

/**
 * **Giải thích đề** or **Cách giải** for one question. The panel stays mounted while hidden so a
 * video keeps its position and a pending generation can finish.
 */
export function LearningAidPanel({ id, action, context, questionId, number, locale, visible, onClose, onContent }: {
  id: string;
  action: AidAction;
  context: AidContext;
  questionId: string;
  number: number | null;
  locale: Locale;
  visible: boolean;
  onClose: () => void;
  /** Called when solution content is shown. */
  onContent?: () => void;
}) {
  const am = aidMessages[locale];
  const [video, setVideo] = useState<Video | null>(null);
  const [written, setWritten] = useState<Written | null>(null);
  const [offerGenerate, setOfferGenerate] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [note, setNote] = useState<string | null>(null);
  const [voting, setVoting] = useState(false);
  const lastRef = useRef<{ intent: AidIntent; key: string; requestId: string | null }>({
    intent: "OPEN",
    key: "",
    requestId: null,
  });
  const contextKey = "attemptId" in context ? `attemptId=${context.attemptId}` : `retrySessionId=${context.retrySessionId}`;
  const mediaQuery = "attemptId" in context
    ? `reviewAttemptId=${context.attemptId}`
    : `retrySessionId=${context.retrySessionId}`;

  const apply = useCallback((result: AidResult) => {
    if (result.kind === "PENDING") {
      lastRef.current.requestId = result.requestId;
      setStatus({ kind: "slow" });
      return;
    }
    lastRef.current = { ...lastRef.current, key: "", requestId: null };
    // A failure leaves what is already on screen, including a saved response being regenerated.
    if (result.kind === "UNAVAILABLE") {
      const message = result.code === "NO_SOLUTION" ? am.noSolution
        : result.code === "AI_UNAVAILABLE" ? am.unavailable : am.failed;
      setStatus({ kind: "error", message, retry: result.code !== "NO_SOLUTION" && result.code !== "AI_UNAVAILABLE" });
      return;
    }
    if (result.kind === "VIDEO") setVideo(result);
    else if (result.kind === "GENERATE_AVAILABLE") setOfferGenerate(true);
    else {
      setWritten(result);
      setOfferGenerate(false);
    }
    setStatus({ kind: "idle" });
    if (result.kind === "VIDEO" || result.kind === "WRITTEN") onContent?.();
  }, [am, onContent]);

  const request = useCallback(async (intent: AidIntent) => {
    // The same key is reused until a result arrives, so a resend never spends quota twice.
    const key = lastRef.current.intent === intent && lastRef.current.key
      ? lastRef.current.key
      : `aid-${questionId}-${intent}-${crypto.randomUUID()}`;
    lastRef.current = { intent, key, requestId: null };
    setStatus({ kind: "loading" });
    setNote(null);
    const timer = window.setTimeout(() => setStatus({ kind: "slow" }), slowAfterMs);
    try {
      const [name, value] = contextKey.split("=");
      const result = await mutate<AidResult>("/api/learning-aids", { questionId, [name]: value, action, intent }, { key });
      apply(result);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (error instanceof ClientApiError && error.code === "AI_QUOTA_EXHAUSTED") {
        lastRef.current.key = "";
        setStatus({ kind: "error", message: am.quota(formatReset(error.retryAt, locale)), retry: false });
      } else {
        setStatus({ kind: "error", message: am.loadFailed, retry: true });
      }
    } finally {
      window.clearTimeout(timer);
    }
  }, [action, am, apply, contextKey, locale, questionId]);

  const retry = useCallback(async () => {
    const { intent, requestId } = lastRef.current;
    if (!requestId) {
      await request(intent);
      return;
    }
    setStatus({ kind: "loading" });
    try {
      apply(await readApi<AidResult>(`/api/learning-aids/requests/${requestId}`));
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setStatus({ kind: "error", message: am.loadFailed, retry: true });
    }
  }, [am.loadFailed, apply, request]);

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void request("OPEN");
  }, [request]);

  useEffect(() => {
    if (!visible) window.speechSynthesis?.cancel();
  }, [visible]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  async function rate(vote: AidVote) {
    if (written?.source !== "AI" || voting) return;
    setVoting(true);
    setNote(null);
    try {
      const [name, value] = contextKey.split("=");
      const saved = await mutate<AidRatingResponse>(
        `/api/learning-aids/responses/${written.responseId}/rating`,
        { vote, [name]: value },
        { method: "PUT", key: `aid-vote-${crypto.randomUUID()}` },
      );
      setWritten({ ...written, vote: saved.vote });
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setNote(am.rateFailed);
    } finally {
      setVoting(false);
    }
  }

  const busy = status.kind === "loading";
  const creating = action === "EXPLAIN" ? am.creatingExplain : am.creatingSolution;

  const readAloud = (sections: AidSection[]) => (
    <button type="button" title={am.listen} aria-label={am.listen}
      onClick={() => { setNote(null); speak(sections, () => setNote(am.listenFailed)); }}>
      <Icon name="sound" />
    </button>
  );

  const fallback = video?.fallback === "READ" ? (
    !written && (
      <button type="button" className="button button-line" disabled={busy} onClick={() => void request("VIDEO_FALLBACK")}>
        {am.readSolution}
      </button>
    )
  ) : video?.fallback === "GENERATE" && !written && (
    <button type="button" className="button button-line" disabled={busy} onClick={() => void request("GENERATE")}>
      {am.generateSolution}
    </button>
  );

  return (
    <div className="aid-panel" id={id} hidden={!visible}>
      {video && (
        <SolutionVideo video={video.video} visible={visible} locale={locale} number={number} fallback={fallback}
          onClose={onClose} />
      )}

      {written?.source === "IMPORTED" && (
        <div className="aid-text">
          <div className="aid-head">
            {am.writtenHeading}
            <div className="aid-acts">{readAloud(written.sections)}</div>
          </div>
          {written.sections.map((section) => <p key={section.language} lang={section.language}>{section.text}</p>)}
          {written.figures.map((figure) => (
            // Authorized media streams through the review or retry context, so next/image is not used.
            // eslint-disable-next-line @next/next/no-img-element
            <img key={figure.mediaId} src={`/api/media/${figure.mediaId}?${mediaQuery}`}
              alt={figure.altText?.trim() || am.figureAlt}
              width={figure.width ?? undefined} height={figure.height ?? undefined} />
          ))}
        </div>
      )}

      {written?.source === "AI" && (
        <div className="aid-text is-ai">
          <div className="aid-head">
            <Icon name="sparkle" />
            {action === "EXPLAIN" ? am.explainHeading : am.solutionHeading}
            <div className="aid-acts">
              {readAloud(written.sections)}
              <button type="button" title={am.helpful} aria-label={am.helpful} aria-pressed={written.vote === "UP"}
                disabled={voting} onClick={() => void rate("UP")}>
                <Icon name="up" />
              </button>
              <button type="button" title={am.notHelpful} aria-label={am.notHelpful}
                aria-pressed={written.vote === "DOWN"} disabled={voting} onClick={() => void rate("DOWN")}>
                <Icon name="downvote" />
              </button>
              <button type="button" title={am.regenerate} aria-label={am.regenerate}
                disabled={busy || status.kind === "slow"} onClick={() => void request("REGENERATE")}>
                <Icon name="retry" />
              </button>
            </div>
          </div>
          {written.sections.map((section) => <p key={section.language} lang={section.language}>{section.text}</p>)}
        </div>
      )}

      <div className="aid-status" role="status">
        {busy && <><span className="spinner" aria-hidden="true" /><p>{written || video ? creating : am.loading}</p></>}
        {status.kind === "slow" && (
          <>
            <p>{am.slow}</p>
            <button type="button" className="button button-line button-sm" onClick={() => void retry()}>{am.retry}</button>
          </>
        )}
        {status.kind === "error" && (
          <>
            <p>{status.message}</p>
            {status.retry && (
              <button type="button" className="button button-line button-sm" onClick={() => void retry()}>{am.retry}</button>
            )}
          </>
        )}
        {status.kind === "idle" && offerGenerate && !written && (
          <button type="button" className="button button-line" onClick={() => void request("GENERATE")}>
            {am.generateSolution}
          </button>
        )}
        {note && <p>{note}</p>}
      </div>
    </div>
  );
}
