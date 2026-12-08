"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { LanguageSwitch } from "./branding";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";
import { RecoveryNotice } from "./ui-states";
import { sampleQuestions, sampleSections } from "@/lib/sample-paper";

export type PreviewIssue = "offline" | "failed" | "stale" | "missing-figure";

const firstQuestion = 8;
const sampleAnswers: Record<number, string> = { 0: "25", 1: "27", 2: "20", 3: "31", 4: "36", 5: "5", 6: "6", 7: "4", 8: "10" };
const sampleFlags: Record<number, boolean> = { 3: true, 8: true };

export function AttemptShell({ mock, initialIssue }: { mock: boolean; initialIssue?: PreviewIssue }) {
  const { locale, m } = usePreview();
  const [index, setIndex] = useState(firstQuestion);
  const [answers, setAnswers] = useState(sampleAnswers);
  const [flags, setFlags] = useState(sampleFlags);
  const [translationOpen, setTranslation] = useState(true);
  const [hintOpen, setHint] = useState(false);
  const [issue, setIssue] = useState(initialIssue);
  const breakDialog = useRef<HTMLDialogElement>(null);
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const questionHeading = useRef<HTMLHeadingElement>(null);
  const question = sampleQuestions[index];
  const total = sampleQuestions.length;
  const answered = (i: number) => Boolean(answers[i]?.trim());
  const answeredCount = sampleQuestions.filter((_, i) => answered(i)).length;
  const flaggedCount = sampleQuestions.filter((_, i) => flags[i]).length;
  const notices = {
    offline: { title: m.offline, description: m.offlineBody },
    failed: { title: m.saveFailed, description: m.saveFailedBody },
    stale: { title: m.stale, description: m.staleBody },
  };

  function goToQuestion(next: number) {
    setHint(false);
    setIndex(next);
    requestAnimationFrame(() => questionHeading.current?.focus());
  }

  function resolveNotice() {
    if (issue === "stale") {
      setAnswers(sampleAnswers);
      setFlags(sampleFlags);
      goToQuestion(firstQuestion);
    }
    setIssue(undefined);
  }

  return (
    <div className="attempt-shell">
      <a href="#question" className="skip-link">{m.skip}</a>
      <header className="attempt-header">
        <div className="attempt-heading">
          <h1>TIMO {m.grade} 2 · {m.qualifier} · {m.paperNumber}</h1>
          <p>{mock ? m.mock : m.practice} · {m.section} {question.sectionNumber} · {m[question.section]}</p>
        </div>
        <div className="attempt-header-actions">
          <span className="attempt-status">{m.previewStatus}</span>
          <LanguageSwitch locale={locale} />
          {!mock && <button type="button" className="button button-icon" aria-label={m.pause}
            onClick={() => breakDialog.current?.showModal()}><Icon name="pause" /></button>}
          {mock ? <button type="button" className="button button-icon" aria-label={m.exit}
            onClick={() => breakDialog.current?.showModal()}><Icon name="close" /></button>
            : <Link href="/learn/na" className="button button-icon" aria-label={m.exit}><Icon name="close" /></Link>}
        </div>
      </header>
      <div className="attempt-progress" role="progressbar" aria-label={m.answered} aria-valuemin={0} aria-valuemax={total} aria-valuenow={answeredCount}>
        <span style={{ width: `${answeredCount / total * 100}%` }} />
      </div>
      {issue && issue !== "missing-figure" && <RecoveryNotice {...notices[issue]} retry={{
        label: issue === "stale" ? m.reloadSaved : m.tryAgain,
        run: resolveNotice,
      }} />}

      <main className="attempt-body">
        <div className="question-column">
          <article className="question-card card" aria-labelledby="question">
          <div className="question-header">
            <h2 id="question" tabIndex={-1} ref={questionHeading}>{m.question} {index + 1}</h2>
            <span className="pill tint-paper">{question.options ? m.choice : m.shortText} · 4 {m.points}</span>
            <div className="question-tools">
              <button type="button" className="button button-line translation-toggle" aria-expanded={translationOpen}
                aria-controls="question-translation" aria-label={m.translationToggle}
                onClick={() => setTranslation(!translationOpen)}>VI</button>
              <button type="button" className="button button-line flag-toggle" aria-pressed={Boolean(flags[index])}
                onClick={() => setFlags({ ...flags, [index]: !flags[index] })}><Icon name="flag" />{m.flag}</button>
            </div>
          </div>

          <p className="question-text" id="question-text" lang="en">{question.figure ? <>Look at the picture below. <mark>How many triangles</mark> are there <mark>in total</mark>?</> : question.prompt}</p>
          <div className="translation-panel" id="question-translation" hidden={!translationOpen}>
            <p><span className="vi-label">{m.translation}:</span> <span lang="vi">{question.translation}</span></p>
          </div>
          {question.figure && (issue === "missing-figure"
            ? <RecoveryNotice title={m.missingFigure} retry={{ label: m.retryFigure, run: resolveNotice }} />
            : <figure className="question-figure">
              <svg width="260" height="170" viewBox="0 0 260 170" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"
                role="img" aria-label={m.figureDescription}>
                <path d="M130 12 20 158h220z" /><path d="M130 12 95 158" /><path d="M130 12 165 158" /><path d="M60 105h140" />
              </svg>
            </figure>)}

          {question.options ? <fieldset className="answer-options" aria-describedby="question-text">
            <legend className="visually-hidden">{m.choiceGroup}</legend>
            {question.options.map((option, optionIndex) => <label className="answer-option" key={option}>
              <input type="radio" name={`question-${index}`} value={option} checked={answers[index] === String(option)}
                onChange={() => setAnswers({ ...answers, [index]: String(option) })} />
              <span className="choice-letter">{String.fromCharCode(65 + optionIndex)}</span><span>{option}</span>
            </label>)}
          </fieldset> : <div className="fields short-answer">
            <label className="field" htmlFor="short-answer">{m.yourAnswer}</label>
            <input className="input" id="short-answer" value={answers[index] ?? ""} autoComplete="off"
              onChange={(event) => setAnswers({ ...answers, [index]: event.target.value })} />
          </div>}

          {!mock && question.figure && <div className="hint-area">
            <button type="button" className="button button-hint" aria-expanded={hintOpen} aria-controls="sample-hint"
              onClick={() => setHint(!hintOpen)}><Icon name="bulb" />{hintOpen ? m.hideHint : m.hint}</button>
            <p id="sample-hint" hidden={!hintOpen} lang="vi">Con hãy tìm các tam giác nhỏ nhất trước, rồi tìm các tam giác ghép từ nhiều phần nhỏ.</p>
          </div>}
          </article>

          <div className="question-nav">
            <button type="button" className="button button-line" disabled={index === 0} onClick={() => goToQuestion(index - 1)}><Icon name="left" />{m.previous}</button>
            <button type="button" className="button button-primary" disabled={index === total - 1} onClick={() => goToQuestion(index + 1)}>{m.next}<Icon name="right" /></button>
          </div>
        </div>

        <nav className="question-jump card" aria-label={m.questions}>
          <div className="question-jump-heading"><h2>{m.questions}</h2><span>{answeredCount} / {total} {m.answered.toLocaleLowerCase(locale)}</span></div>
          {sampleSections.map((section, sectionIndex) => {
            const indices = sampleQuestions.flatMap((item, i) => item.section === section.name ? [i] : []);
            return <section className="question-set" key={section.name}>
              <h3>{m.section} {sectionIndex + 1} · {m[section.name]}</h3>
              <div className="question-grid">
                {indices.map((i) => <button type="button" key={i}
                  className="question-number" aria-current={index === i ? "step" : undefined}
                  data-answered={answered(i)} data-flagged={Boolean(flags[i])}
                  aria-label={`${m.openQuestion} ${i + 1} · ${answered(i) ? m.answered : m.unanswered}${flags[i] ? ` · ${m.flag}` : ""}`}
                  onClick={() => goToQuestion(i)}>{i + 1}</button>)}
              </div>
            </section>;
          })}
          <div className="question-legend">
            <span><i className="tint-leaf" />{m.answered}</span>
            <span><i />{m.unanswered}</span>
            <span><i className="flag-dot" />{m.flag}</span>
          </div>
        </nav>
      </main>

      <footer className="attempt-footer"><div>
        <p>{m.encouragement}</p>
        <button type="button" className="button button-sun" onClick={() => reviewDialog.current?.showModal()}>{m.reviewAnswers}</button>
      </div></footer>

      <dialog ref={breakDialog} className="modal" aria-labelledby="break-title">
        <h2 id="break-title">{mock ? m.leaveMock : m.breakTitle}</h2>
        <p>{mock ? m.leavePreview : m.breakText}</p>
        <div className="modal-actions">
          <Link className="button button-line" href="/learn/na">{m.home}</Link>
          <button type="button" className="button button-primary" onClick={() => breakDialog.current?.close()}>{m.continue}</button>
        </div>
      </dialog>
      <dialog ref={reviewDialog} className="modal" aria-labelledby="review-title">
        <h2 id="review-title">{m.reviewAnswers}</h2>
        <dl className="review-summary">
          <div className="tint-leaf"><dt>{m.answered}</dt><dd>{answeredCount}</dd></div>
          <div className="tint-sun"><dt>{m.remaining}</dt><dd>{total - answeredCount}</dd></div>
          <div className="tint-berry"><dt>{m.flag}</dt><dd>{flaggedCount}</dd></div>
        </dl>
        <p>{m.reviewPreview}</p>
        <div className="modal-actions"><button type="button" className="button button-primary" onClick={() => reviewDialog.current?.close()}>{m.continue}</button></div>
      </dialog>
    </div>
  );
}
