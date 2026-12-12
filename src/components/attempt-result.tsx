"use client";

import Link from "next/link";
import { badgeText } from "@/lib/home-messages";
import { paperMessages } from "@/lib/paper-messages";
import {
  formatPaperTitle,
  formatPoints,
  topicLabel,
  type AttemptResult,
  type ChildQuestionOutcome,
} from "@/lib/paper-types";
import type { Locale } from "@/lib/messages";
import { LanguageSwitch } from "./branding";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";

function formatNumberList(numbers: number[], locale: Locale): string {
  if (numbers.length === 0) return "";
  if (numbers.length === 1) return String(numbers[0]);
  if (numbers.length === 2) {
    return locale === "vi"
      ? `${numbers[0]} và ${numbers[1]}`
      : `${numbers[0]} and ${numbers[1]}`;
  }
  return numbers.join(", ");
}

function outcomeMeta(outcome: ChildQuestionOutcome, locale: Locale) {
  const pm = paperMessages[locale];
  if (outcome === "CORRECT") {
    return { label: pm.resultOutcomeCorrect, tone: "pill-leaf" };
  }
  if (outcome === "BLANK") {
    return { label: pm.resultOutcomeBlank, tone: "pill-gray" };
  }
  return { label: pm.resultOutcomeRevisit, tone: "pill-berry" };
}

const confettiPieces = Array.from({ length: 36 }, (_, index) => ({
  left: `${((index * 29 + 7) % 96) + 2}%`,
  delay: `${((index * 17) % 12) / 10}s`,
  tone: index % 5,
}));

function ResultStar({ earned, middle }: { earned: boolean; middle?: boolean }) {
  return (
    <svg
      className={middle ? "result-star-mid" : "result-star"}
      viewBox="0 0 24 24"
      fill={earned ? "#FFC23D" : "#EFECE3"}
      stroke={earned ? "#D99A12" : "#D6D1C2"}
      strokeWidth="1.2"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
    </svg>
  );
}

export function AttemptResultView({ result }: { result: AttemptResult }) {
  const { locale, m } = usePreview();
  const pm = paperMessages[locale];

  const paperTitle = formatPaperTitle(result.paper, locale);
  const minutes = Math.round(result.activeDurationSeconds / 60);
  const summaryText = result.receipt.submissionReason === "DEADLINE"
    ? pm.resultSummaryDeadline(result.answeredCount, result.totalQuestions)
    : minutes >= 1
      ? pm.resultSummaryManualTimed(result.answeredCount, result.totalQuestions, minutes)
      : pm.resultSummaryManual(result.answeredCount, result.totalQuestions);

  const blankSummaryText = result.blankCount > 0
    ? pm.resultBlanksSummary(result.blankCount, formatNumberList(result.blankNumbers, locale))
    : pm.resultNoBlanks;

  return (
    <div className="result-page">
      <div className="result-confetti" aria-hidden="true">
        {confettiPieces.map((piece, idx) => (
          <i
            key={idx}
            data-tone={piece.tone}
            style={{ left: piece.left, animationDelay: piece.delay }}
          />
        ))}
      </div>

      <div className="result-topbar">
        <span className="result-paper-tag">{paperTitle}</span>
        <LanguageSwitch locale={locale} />
      </div>

      <main className="result-main">
        <div
          className="result-stars"
          role="img"
          aria-label={pm.starsEarnedLabel(result.starsEarned)}
        >
          <ResultStar earned={result.starsEarned >= 1} />
          <ResultStar earned={result.starsEarned >= 2} middle />
          <ResultStar earned={result.starsEarned >= 3} />
        </div>

        <h1>{pm.resultHeading(result.learner.nickname)}</h1>
        <p className="result-summary">{summaryText}</p>
        <p className="result-blanks">{blankSummaryText}</p>

        <div className="result-score">
          <span className="result-score-num">{formatPoints(result.effectivePoints)}</span>
          <small>/ {formatPoints(result.maxPoints)} {pm.resultScoreUnit}</small>
        </div>
        <p className="result-score-status">
          {result.provisional ? pm.resultScoreProvisional : pm.resultScoreReviewed}
        </p>

        <div className="result-wins">
          <div className="result-win">
            <div className="result-win-ico tint-leaf">
              <Icon name="check" />
            </div>
            <strong>{pm.resultCorrectCount(result.correctCount)}</strong>
          </div>

          <div className="result-win">
            <div className="result-win-ico tint-sky">
              <Icon name="chart" />
            </div>
            {result.bestTopic ? (
              <>
                <strong>
                  {topicLabel(result.bestTopic.topic, locale)} · {result.bestTopic.correctCount}/{result.bestTopic.totalCount}
                </strong>
                <span>{pm.resultBestTopicCaption}</span>
              </>
            ) : (
              <>
                <strong>{pm.resultCompletedCardTitle(result.answeredCount, result.totalQuestions)}</strong>
                <span>{pm.resultCompletedCardCaption}</span>
              </>
            )}
          </div>

          <div className="result-win">
            <div className="result-win-ico tint-berry">
              <Icon name="retry" />
            </div>
            <strong>{pm.resultRevisitCount(result.revisitCount)}</strong>
            {result.retryAddedCount > 0 && (
              <span>{pm.resultRetryAdded(result.retryAddedCount)}</span>
            )}
          </div>
        </div>

        {result.earnedBadges.map((badge) => (
          <div key={badge.code} className="result-badge-earned">
            <div className="result-medal">
              <Icon name="target" />
            </div>
            <div>
              <span className="result-new-tag">{pm.resultNewBadgeTag}</span>
              <strong>{badgeText[locale][badge.code].name}</strong>
              <span>{pm.resultNewBadgeBonus}</span>
            </div>
          </div>
        ))}

        <details className="result-outcomes">
          <summary>{pm.resultOutcomesSummary}</summary>
          <ol>
            {result.outcomes.map((item) => {
              const badge = outcomeMeta(item.outcome, locale);
              return (
                <li key={item.questionId}>
                  <span>{m.question} {item.number}</span>
                  <span className={`result-pill ${badge.tone}`}>{badge.label}</span>
                </li>
              );
            })}
          </ol>
        </details>

        <div className="result-cta">
          <Link className="button button-line result-cta-btn" href={result.homeUrl}>
            {pm.backToHome}
          </Link>
          <Link className="button button-primary result-cta-btn" href={result.reviewUrl}>
            <Icon name="users" />
            {pm.resultReviewWithParent}
          </Link>
        </div>
      </main>
    </div>
  );
}
