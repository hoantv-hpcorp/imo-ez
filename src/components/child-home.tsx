"use client";

import Link from "next/link";
import { homeMessages } from "@/lib/home-messages";
import type { HomeRecommendation, HomeResume, LearnerHome } from "@/lib/home-types";
import type { Locale } from "@/lib/messages";
import { paperMessages } from "@/lib/paper-messages";
import { formatPaperTitle, roundLabel } from "@/lib/paper-types";
import { HomeNotes } from "./home-notes";
import { Icon } from "./icons";

const ringLength = 314;

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function paperHref(learnerId: string, paperId: string) {
  return `/learn/${learnerId}/papers?paper=${paperId}`;
}

export function ChildHome({ home, name, locale }: { home: LearnerHome; name: string; locale: Locale }) {
  const hm = homeMessages[locale];
  const base = `/learn/${home.learnerId}`;
  const date = new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB",
    { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${home.today}T00:00:00.000Z`));

  // With nothing unfinished, the best recommendation takes the resume slot and is not repeated.
  const featured = home.resume.length === 0 ? home.recommendations[0] : undefined;
  const others = featured ? home.recommendations.slice(1) : home.recommendations;

  return (
    <>
      <div className="home-top">
        <div>
          <h1>{hm.greeting(home.hour, name)}</h1>
          <p>{date}</p>
        </div>
        <span className="home-chip"><Icon name="flame" />{hm.studyDaysChip(home.studyDays)}</span>
        <span className="home-chip"><Icon name="star" />{hm.starsChip(home.stars)}</span>
      </div>

      <GoalHero home={home} locale={locale} />

      <div className="home-split">
        <section className="home-resume">
          {home.resume.length > 0 ? (
            <>
              <div className="home-section-head">
                <h2>{paperMessages[locale].homeResumeTitle}</h2>
                <Link href={`${base}/papers`}>{hm.openPapers}</Link>
              </div>
              <ul>
                {home.resume.map((item) => <ResumeCard key={item.attemptId} item={item} locale={locale} />)}
              </ul>
            </>
          ) : featured ? (
            <>
              <div className="home-section-head">
                <h2>{hm.suggestionsTitle}</h2>
                <Link href={`${base}/papers`}>{hm.allPapers}</Link>
              </div>
              <RecommendationCard item={featured} learnerId={home.learnerId} locale={locale} />
            </>
          ) : (
            <div className="card home-nothing">
              <h2>{hm.nothingTitle}</h2>
              <div>
                <Link className="button button-primary" href={`${base}/papers`}>{hm.openPapers}</Link>
                <Link className="button button-line" href={`${base}/vocabulary`}>{hm.openVocabulary}</Link>
              </div>
            </div>
          )}
        </section>
        <StreakCard home={home} locale={locale} />
      </div>

      {others.length > 0 && (
        <section className="home-suggestions" aria-labelledby="home-suggestions-title">
          <div className="home-section-head">
            <h2 id="home-suggestions-title">{featured ? paperMessages[locale].homePapersTitle : hm.suggestionsTitle}</h2>
            {!featured && <Link href={`${base}/papers`}>{hm.allPapers}</Link>}
          </div>
          <div className="home-rec-grid">
            {others.map((item) => <RecommendationCard key={item.kind} item={item} learnerId={home.learnerId} locale={locale} />)}
          </div>
        </section>
      )}

      <HomeNotes key={home.learnerId} learnerId={home.learnerId} locale={locale} initialNotes={home.notes} />
    </>
  );
}

function GoalHero({ home, locale }: { home: LearnerHome; locale: Locale }) {
  const hm = homeMessages[locale];
  const { target, count, met } = home.goal;
  const base = `/learn/${home.learnerId}`;
  const retry = home.recommendations.find((item) => item.kind === "RETRY");
  const paper = home.recommendations.find(
    (item): item is Extract<HomeRecommendation, { paper: unknown }> => "paper" in item);

  const action = met
    ? { href: `${base}/garden`, label: hm.openGarden }
    : retry?.kind === "RETRY"
      // A retry session holds at most five questions.
      ? { href: `${base}/retry`, label: hm.quickRetry(Math.min(retry.dueCount, 5)) }
      : home.resume[0]
        ? { href: `/attempts/${home.resume[0].attemptId}`, label: hm.resumePaper }
        : paper
          ? { href: paperHref(home.learnerId, paper.paper.paperId), label: hm.startPaper }
          : { href: `${base}/papers`, label: hm.openPapers };

  return (
    <section className="home-hero" aria-labelledby="home-goal-title">
      <div>
        <span className="home-hero-tag">{hm.goalTag}</span>
        <h2 id="home-goal-title">
          {met ? hm.goalMet : count === 0 ? hm.goalStart(target) : hm.goalRemaining(target - count)}
        </h2>
        <p>{met ? hm.goalMetBody : hm.goalBody(target)}</p>
        <Link className="button home-hero-action" href={action.href}><Icon name="play" />{action.label}</Link>
      </div>
      <div className="home-ring" role="img" aria-label={hm.goalRing(count, target)}>
        <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
          <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="12" />
          {count > 0 && <circle cx="60" cy="60" r="50" fill="none" stroke="#FFC23D" strokeWidth="12" strokeLinecap="round"
            strokeDasharray={ringLength} strokeDashoffset={ringLength * (1 - Math.min(count / target, 1))} />}
        </svg>
        <div aria-hidden="true">
          <span className="home-ring-count">{count}<small>/{target}</small></span>
          <span>{hm.goalRingCaption}</span>
        </div>
      </div>
    </section>
  );
}

function ResumeCard({ item, locale }: { item: HomeResume; locale: Locale }) {
  const hm = homeMessages[locale];
  const titleId = `resume-paper-${item.attemptId}`;
  const details = [
    item.section && hm.sectionOf(item.section.number, item.section.count),
    hm.answeredOf(item.answeredCount, item.totalCount),
    item.elapsedSeconds !== null && clock(item.elapsedSeconds),
  ].filter(Boolean).join(" · ");

  return (
    <li className="card home-resume-card">
      <span className="paper-icon tint-sky"><Icon name="book" /></span>
      <div className="home-paper-copy">
        <span className="pill tint-sky">{item.mode === "MOCK" ? hm.mockInProgress : hm.inProgress}</span>
        <h3 id={titleId}>{formatPaperTitle(item.paper, locale)}</h3>
        <p>{details}</p>
        <div className="home-bar" aria-hidden="true">
          <i style={{ width: `${item.totalCount ? (item.answeredCount / item.totalCount) * 100 : 0}%` }} />
        </div>
      </div>
      <Link className="button button-primary" href={`/attempts/${item.attemptId}`} aria-describedby={titleId}>
        {paperMessages[locale].resumeAction}<Icon name="right" />
      </Link>
    </li>
  );
}

function StreakCard({ home, locale }: { home: LearnerHome; locale: Locale }) {
  const hm = homeMessages[locale];
  return (
    <section className="card home-streak" aria-labelledby="home-streak-title">
      <h3 id="home-streak-title">{hm.streakTitle(home.streakWeeks)}</h3>
      <ol>
        {home.week.map((day, index) => {
          const isToday = day.date === home.today;
          const upcoming = day.date > home.today;
          const status = day.studied ? hm.dayStudied
            : isToday ? hm.dayToday : upcoming ? hm.dayUpcoming : hm.dayMissed;
          return (
            <li key={day.date} className={`${day.studied ? "done" : ""}${isToday ? " today" : ""}`}
              aria-current={isToday ? "date" : undefined}>
              <span className="home-day" aria-hidden="true">
                {day.studied ? <Icon name={isToday ? "flame" : "check"} />
                  : isToday ? <Icon name="flame" /> : upcoming ? "·" : <Icon name="close" />}
              </span>
              <span aria-hidden="true">{hm.weekdays[index]}</span>
              <span className="sr-only">{`${hm.weekdays[index]}: ${status}`}</span>
            </li>
          );
        })}
      </ol>
      <p>{hm.streakHint}</p>
    </section>
  );
}

function RecommendationCard({ item, learnerId, locale }: {
  item: HomeRecommendation;
  learnerId: string;
  locale: Locale;
}) {
  const hm = homeMessages[locale];
  if (item.kind === "RETRY") {
    return (
      <Link className="home-rec home-rec-quick" href={`/learn/${learnerId}/retry`}>
        <span className="home-rec-icon"><Icon name="retry" /></span>
        <h3>{hm.retryTitle(item.dueCount)}</h3>
        <p>{hm.retryBody}</p>
        <span className="home-rec-meta"><span><Icon name="clock" />{hm.minutes(Math.min(item.dueCount, 5))}</span></span>
      </Link>
    );
  }
  if (item.kind === "VOCABULARY") {
    const { deck } = item;
    return (
      <Link className="home-rec" href={`/learn/${learnerId}/vocabulary?deck=${deck.deckId}`}>
        <span className="home-rec-pills"><span className="pill tint-plum">{hm.vocabularyTag}</span></span>
        <h3><span aria-hidden="true">{deck.emoji} </span>{deck.title[locale]}</h3>
        <p>{item.revealedTerms.length > 0 ? hm.vocabularyRevealedBody(item.revealedTerms) : hm.vocabularyBody}</p>
        <span className="home-rec-meta">
          <span><Icon name="words" />{hm.vocabularyProgress(deck.rememberedCount, deck.totalCount)}</span>
        </span>
      </Link>
    );
  }
  const assigned = item.kind === "ASSIGNED_PAPER";
  return (
    <Link className="home-rec" href={paperHref(learnerId, item.paper.paperId)}>
      <span className="home-rec-pills">
        {assigned && <span className="pill tint-sun">{hm.assignedTag}</span>}
        {item.paper.round && <span className="pill tint-leaf">{roundLabel(item.paper.round, locale, true)}</span>}
        <span className="pill tint-paper">{hm.questionCount(item.questionCount)}</span>
      </span>
      <h3>{formatPaperTitle(item.paper, locale)}</h3>
      <p>{assigned ? hm.assignedBody : hm.newBody}</p>
      {item.durationMinutes !== null && (
        <span className="home-rec-meta"><span><Icon name="clock" />{hm.minutes(item.durationMinutes)}</span></span>
      )}
    </Link>
  );
}
