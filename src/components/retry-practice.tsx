"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClientApiError, mutate, recoverFamilyAccess } from "@/lib/client-api";
import type { Locale } from "@/lib/messages";
import {
  formatPaperTitle,
  topicLabel,
  type AidResult,
  type AttemptMediaRef,
  type RetryAnswerResponse,
  type RetryQuestion,
  type RetrySessionResponse,
} from "@/lib/paper-types";
import { retryMessages } from "@/lib/retry-messages";
import { studyTimeZone } from "@/lib/study-day";
import { Icon } from "./icons";
import { RecoveryNotice } from "./ui-states";

type Feedback =
  | { kind: "none" }
  | { kind: "incorrect"; answer: RetryAnswerResponse; choice: string | null }
  | { kind: "correct"; answer: RetryAnswerResponse; choice: string | null };

type SolutionState =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "open"; result: AidResult };

const letters = "ABCDEFGHIJ";

function formatStudyDate(iso: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", {
    day: "numeric",
    month: "long",
    timeZone: studyTimeZone,
  }).format(new Date(iso));
}

function RetryMedia({ media, sessionId }: { media: AttemptMediaRef; sessionId: string }) {
  return (
    // Authorized media streams through the retry session context, so next/image is not used.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="retry-figure"
      src={`/api/media/${media.mediaId}?retrySessionId=${encodeURIComponent(sessionId)}`}
      alt={media.altText ?? ""}
      width={media.width ?? undefined}
      height={media.height ?? undefined}
      loading="lazy"
    />
  );
}

export function RetryPractice({ learnerId, locale, title }: { learnerId: string; locale: Locale; title: string }) {
  const rm = retryMessages[locale];
  const [session, setSession] = useState<RetrySessionResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>({ kind: "none" });
  const [pending, setPending] = useState(false);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [textAnswer, setTextAnswer] = useState("");
  const [solution, setSolution] = useState<SolutionState>({ kind: "closed" });
  const [nextDueAt, setNextDueAt] = useState<string | null>(null);
  const [butterfly, setButterfly] = useState(false);
  const sessionKeyRef = useRef(`retry-session-${learnerId}-${crypto.randomUUID()}`);
  const answerKeyRef = useRef<{ body: string; key: string } | null>(null);
  const feedbackRef = useRef<HTMLHeadingElement | null>(null);
  const questionRef = useRef<HTMLParagraphElement | null>(null);

  const loadSession = useCallback(async () => {
    setLoadError(false);
    try {
      const result = await mutate<RetrySessionResponse>(
        `/api/learners/${learnerId}/retry-sessions`,
        {},
        { key: sessionKeyRef.current },
      );
      setSession(result);
      setNextDueAt(result.nextDueAt);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setLoadError(true);
    }
  }, [learnerId]);

  useEffect(() => {
    // The session key stays stable, so a repeated mount returns the same session.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (feedback.kind !== "none") feedbackRef.current?.focus();
  }, [feedback.kind]);

  const question: RetryQuestion | undefined = session?.questions[index];

  async function submitAnswer(answer: { optionId: string } | { text: string }) {
    if (!session?.sessionId || !question || pending) return;
    setPending(true);
    setAnswerError(null);
    const body = JSON.stringify({ questionId: question.questionId, answer });
    const key = answerKeyRef.current?.body === body
      ? answerKeyRef.current.key
      : `retry-answer-${question.questionId}-${crypto.randomUUID()}`;
    answerKeyRef.current = { body, key };
    try {
      const result = await mutate<RetryAnswerResponse>(
        `/api/retry-sessions/${session.sessionId}/answers`,
        { questionId: question.questionId, answer },
        { key },
      );
      answerKeyRef.current = null;
      const choice = "optionId" in answer ? answer.optionId : null;
      if (result.verdict === "CORRECT") {
        setFeedback({ kind: "correct", answer: result, choice });
        if (result.butterflyEarned) setButterfly(true);
        if (result.nextDueAt && (!nextDueAt || result.nextDueAt < nextDueAt)) setNextDueAt(result.nextDueAt);
      } else {
        setFeedback({ kind: "incorrect", answer: result, choice });
      }
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (error instanceof ClientApiError && error.code === "INVALID_INPUT") {
        answerKeyRef.current = null;
        setAnswerError(rm.answerInvalid);
      } else {
        setAnswerError(rm.answerFailed);
      }
    } finally {
      setPending(false);
    }
  }

  async function openSolution(intent: "OPEN" | "VIDEO_FALLBACK") {
    if (!session?.sessionId || !question) return;
    setSolution({ kind: "loading" });
    try {
      const result = await mutate<AidResult>(
        "/api/learning-aids",
        { questionId: question.questionId, retrySessionId: session.sessionId, action: "SOLUTION", intent },
        { key: `retry-aid-${question.questionId}-${intent}-${crypto.randomUUID()}` },
      );
      setSolution({ kind: "open", result });
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      setSolution({ kind: "error" });
    }
  }

  function tryAgain() {
    setFeedback({ kind: "none" });
    setAnswerError(null);
    questionRef.current?.focus();
  }

  function nextQuestion() {
    if (!session) return;
    if (index + 1 < session.questions.length) {
      setIndex(index + 1);
      setFeedback({ kind: "none" });
      setSolution({ kind: "closed" });
      setTextAnswer("");
      setAnswerError(null);
      questionRef.current?.focus();
    } else {
      setFinished(true);
    }
  }

  const heading = (progress: string | null) => (
    <div className="retry-topbar">
      <h1>{title}</h1>
      {progress && <p>{progress}</p>}
    </div>
  );

  if (loadError) {
    return <section className="retry-quiz">{heading(null)}
      <RecoveryNotice title={rm.loadFailed} retry={{ label: rm.tryAgain, run: () => void loadSession() }} /></section>;
  }
  if (!session) {
    return <section className="retry-quiz">{heading(null)}
      <div className="retry-card" role="status"><span className="spinner" aria-hidden="true" /> {rm.loading}</div></section>;
  }

  if (finished || session.queueState !== "DUE" || !question) {
    const scheduled = finished ? nextDueAt : session.nextDueAt;
    if (scheduled || finished) {
      return (
        <section className="retry-quiz">
          {heading(null)}
          <div className="retry-card retry-done" aria-labelledby="retry-done-title">
            <h2 id="retry-done-title">{rm.doneTitle}</h2>
            {scheduled && <p>{rm.scheduledBody(formatStudyDate(scheduled, locale))}</p>}
            <div className="retry-actions">
              <Link className="button button-line" href={`/learn/${learnerId}`}>{rm.homeAction}</Link>
              {butterfly && <Link className="button button-line" href={`/learn/${learnerId}/garden`}>{rm.gardenAction}</Link>}
            </div>
          </div>
        </section>
      );
    }
    return (
      <section className="retry-quiz">
        {heading(null)}
        <div className="retry-card retry-done" aria-labelledby="retry-empty-title">
          <h2 id="retry-empty-title">{rm.emptyTitle}</h2>
          <p>{rm.emptyBody}</p>
          <div className="retry-actions">
            <Link className="button button-primary" href={`/learn/${learnerId}/papers`}>{rm.papersAction}</Link>
          </div>
        </div>
      </section>
    );
  }

  const answered = feedback.kind !== "none";
  const correct = feedback.kind === "correct" ? feedback.answer : null;
  const incorrect = feedback.kind === "incorrect" ? feedback.answer : null;
  const paperTitle = question.origin.paper.number != null
    ? rm.paperNumber(question.origin.paper.number)
    : formatPaperTitle(question.origin.paper, locale);
  const reviewHref = `/parent/review/${question.origin.attemptId}`;
  const solutionResult = solution.kind === "open" ? solution.result : null;
  const sessionId = session.sessionId ?? "";

  let correctDetail = "";
  if (correct) {
    if (correct.coached) correctDetail = rm.correctCoached;
    else if (correct.graduated) correctDetail = correct.butterflyEarned ? rm.correctGraduated : rm.correctGraduatedAgain;
    else correctDetail = correct.streakAdvanced ? rm.correctFirst : rm.correctRepeat;
  }

  return (
    <section className="retry-quiz" aria-labelledby="retry-question-text">
      {heading(rm.progress(index + 1, session.questions.length))}
      <article className="retry-card">
        <p className="retry-origin">
          <Icon name="retry" />
          <span>
            {rm.origin} · {rm.originDetail(paperTitle, question.origin.number, topicLabel(question.origin.topic, locale))}
            {question.parentAssigned && <> · {rm.parentAssigned}</>}
          </span>
        </p>
        <p className="retry-question" id="retry-question-text" lang="en" tabIndex={-1} ref={questionRef}>
          {question.originalText}
        </p>
        {question.figures.length > 0 && (
          <div className="retry-figures">
            {question.figures.map((figure) => (
              <RetryMedia key={`${figure.purpose}-${figure.position}`} media={figure} sessionId={sessionId} />
            ))}
          </div>
        )}

        {question.type === "CHOICE" ? (
          <div className="retry-options" role="group" aria-labelledby="retry-question-text">
            {question.options.map((option, optionIndex) => {
              const chosen = feedback.kind !== "none" && feedback.choice === option.id;
              const tone = chosen ? (feedback.kind === "correct" ? "right" : "wrong") : undefined;
              return (
                <button
                  key={option.id}
                  type="button"
                  className="retry-option"
                  data-state={tone}
                  disabled={answered || pending}
                  onClick={() => void submitAnswer({ optionId: option.id })}
                >
                  <span className="retry-option-key">{letters[optionIndex] ?? option.id}</span>
                  {option.media
                    ? <RetryMedia media={option.media} sessionId={sessionId} />
                    : <span lang="en">{option.text}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <form
            className="retry-text-answer"
            onSubmit={(event) => {
              event.preventDefault();
              if (textAnswer.trim()) void submitAnswer({ text: textAnswer });
            }}
          >
            <input
              className="input"
              type="text"
              maxLength={200}
              value={textAnswer}
              placeholder={rm.answerPlaceholder}
              aria-labelledby="retry-question-text"
              aria-invalid={feedback.kind === "incorrect"}
              disabled={answered || pending}
              onChange={(event) => setTextAnswer(event.target.value)}
            />
            <button type="submit" className="button button-primary" disabled={answered || pending || !textAnswer.trim()}>
              {rm.checkAction}
            </button>
          </form>
        )}
        {answerError && <p className="field-error" role="alert">{answerError}</p>}

        {incorrect && (
          <div className="retry-feedback retry-feedback-try">
            <h3 tabIndex={-1} ref={feedbackRef}>{rm.incorrectTitle}</h3>
            {incorrect.hint && (
              <p><strong>{rm.hintLabel}</strong> · <span lang={incorrect.hint.language}>{incorrect.hint.text}</span></p>
            )}
            <div className="retry-actions">
              <button type="button" className="button button-sun" onClick={tryAgain}>{rm.tryAgain}</button>
              {incorrect.solutionEligible ? (
                <button
                  type="button"
                  className="button button-line"
                  aria-expanded={solution.kind !== "closed"}
                  aria-controls="retry-solution"
                  disabled={solution.kind === "loading"}
                  onClick={() => {
                    if (solution.kind === "open") setSolution({ kind: "closed" });
                    else void openSolution("OPEN");
                  }}
                >
                  {rm.solutionAction}
                </button>
              ) : (
                <Link className="button button-line" href={reviewHref}>{rm.reviewTogether}</Link>
              )}
            </div>
            {solution.kind !== "closed" && (
              <div className="retry-solution" id="retry-solution">
                {solution.kind === "loading" && <span className="spinner" aria-hidden="true" />}
                {solution.kind === "error" && (
                  <div className="retry-actions">
                    <p role="status">{rm.solutionLoadFailed}</p>
                    <button type="button" className="button button-line" onClick={() => void openSolution("OPEN")}>{rm.tryAgain}</button>
                  </div>
                )}
                {solutionResult?.kind === "VIDEO" && (
                  <div className="retry-actions">
                    <a className="button button-line" href={solutionResult.video.url} target="_blank" rel="noopener noreferrer">
                      {rm.videoLink}
                    </a>
                    {solutionResult.textAvailable && (
                      <button type="button" className="button button-line" onClick={() => void openSolution("VIDEO_FALLBACK")}>
                        {rm.readSolution}
                      </button>
                    )}
                  </div>
                )}
                {solutionResult?.kind === "WRITTEN" && (
                  <>
                    <p lang={solutionResult.language} className="retry-solution-text">{solutionResult.text}</p>
                    {solutionResult.figures.map((figure) => (
                      <RetryMedia key={figure.mediaId} media={figure} sessionId={sessionId} />
                    ))}
                  </>
                )}
                {solutionResult?.kind === "UNAVAILABLE" && (
                  <div className="retry-actions">
                    <p role="status">{rm.solutionUnavailable}</p>
                    <Link className="button button-line" href={reviewHref}>{rm.reviewTogether}</Link>
                  </div>
                )}
                {(solutionResult?.kind === "VIDEO" || solutionResult?.kind === "WRITTEN") && (
                  <p className="retry-coached-note">{rm.coachedNote}</p>
                )}
              </div>
            )}
          </div>
        )}

        {correct && (
          <div className="retry-feedback">
            <h3 tabIndex={-1} ref={feedbackRef}>{rm.correctTitle}</h3>
            <p>{correctDetail}</p>
            <div className="retry-actions">
              <button type="button" className="button button-primary" onClick={nextQuestion}>
                {index + 1 < session.questions.length ? rm.nextAction : rm.finishAction}
              </button>
              {correct.butterflyEarned && (
                <Link className="button button-line" href={`/learn/${learnerId}/garden`}>{rm.gardenAction}</Link>
              )}
            </div>
          </div>
        )}
      </article>
    </section>
  );
}
