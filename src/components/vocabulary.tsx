"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import type { Locale } from "@/lib/messages";
import { vocabularyMessages } from "@/lib/vocabulary-messages";
import type {
  LearnerVocabulary,
  VocabularyCardView,
  VocabularyDeckView,
  VocabularyMarkResponse,
  VocabularyState,
} from "@/lib/vocabulary-types";
import { Icon } from "./icons";

/** Resume on the first card, in deck order, that is new or still needs practice. */
function resumeIndex(cards: VocabularyCardView[]) {
  return Math.max(0, cards.findIndex((card) => card.state !== "REMEMBERED"));
}

/** The next card still to remember after `from`, wrapping around. Stays put when none is left. */
function nextIndex(cards: VocabularyCardView[], from: number) {
  for (let step = 1; step < cards.length; step++) {
    const index = (from + step) % cards.length;
    if (cards[index].state !== "REMEMBERED") return index;
  }
  return from;
}

/**
 * Play the approved recording when the card has one, otherwise read the term with an English voice
 * on the device (OQ-09).
 */
function useCardAudio(deckId: string | undefined) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const request = useRef(0);
  const [failed, setFailed] = useState(false);

  const stop = useCallback(() => {
    request.current += 1;
    audio.current?.pause();
    audio.current = null;
    window.speechSynthesis?.cancel();
    setFailed(false);
  }, []);

  useEffect(() => {
    // Some browsers load their voice list only after the first request for it.
    window.speechSynthesis?.getVoices();
    return stop;
  }, [stop]);

  function play(card: VocabularyCardView) {
    stop();
    const current = request.current;
    const fail = () => {
      if (request.current === current) setFailed(true);
    };

    const readAloud = () => {
      if (request.current !== current) return;
      const voices = window.speechSynthesis?.getVoices().filter((voice) => /^en(?:[-_]|$)/i.test(voice.lang)) ?? [];
      const voice = voices.find((item) => item.localService) ?? voices[0];
      if (!voice) return fail();
      const utterance = new SpeechSynthesisUtterance(card.term);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onerror = (event) => {
        if (event.error !== "canceled" && event.error !== "interrupted") fail();
      };
      window.speechSynthesis.speak(utterance);
    };

    if (!card.audioMediaId) return readAloud();
    const element = new Audio(`/api/media/${card.audioMediaId}?deckId=${deckId}`);
    audio.current = element;
    let fellBack = false;
    const fallBack = () => {
      if (!fellBack) readAloud();
      fellBack = true;
    };
    element.onerror = fallBack;
    element.play().catch(fallBack);
  }

  return { play, stop, failed };
}

export function Vocabulary({ initial, locale }: { initial: LearnerVocabulary; locale: Locale }) {
  const vm = vocabularyMessages[locale];
  const [data, setData] = useState(initial);
  const [index, setIndex] = useState(() => resumeIndex(initial.deck?.cards ?? []));
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"save" | "load" | null>(null);
  /** Changes on every marking and deck choice, so an older reload cannot overwrite it. */
  const version = useRef(0);
  const pending = useRef<{ cardId: string; state: VocabularyState; key: string } | null>(null);
  const deck = data.deck;
  const audio = useCardAudio(deck?.deckId);
  const card = deck?.cards[Math.min(index, deck.cards.length - 1)];
  const base = `/api/learners/${data.learnerId}/vocabulary`;

  // Another device may have marked cards since this page was rendered or last seen.
  const deckId = deck?.deckId;
  useEffect(() => {
    if (!deckId) return;
    let active = true;
    async function refresh() {
      const seen = version.current;
      try {
        const next = await readApi<LearnerVocabulary>(`${base}?deckId=${deckId}`);
        if (active && seen === version.current) setData(next);
      } catch (problem) {
        recoverFamilyAccess(problem);
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [base, deckId]);

  function show(next: number) {
    audio.stop();
    setFlipped(false);
    setIndex(next);
  }

  async function openDeck(nextDeckId: string) {
    if (busy || nextDeckId === deck?.deckId) return;
    const seen = ++version.current;
    setError(null);
    try {
      const next = await readApi<LearnerVocabulary>(`${base}?deckId=${nextDeckId}`);
      if (seen !== version.current) return;
      setData(next);
      show(resumeIndex(next.deck?.cards ?? []));
      window.history.replaceState(null, "", `?deck=${nextDeckId}`);
    } catch (problem) {
      if (!recoverFamilyAccess(problem)) setError("load");
    }
  }

  async function mark(state: VocabularyState) {
    if (!deck || !card || busy) return;
    // Repeating an unconfirmed marking reuses its key, so it is saved once.
    const request = pending.current?.cardId === card.cardId && pending.current.state === state
      ? pending.current
      : { cardId: card.cardId, state, key: crypto.randomUUID() };
    pending.current = request;
    setBusy(true);
    setError(null);
    try {
      const saved = await mutate<VocabularyMarkResponse>(`${base}/${card.cardId}`, { state },
        { method: "PUT", key: request.key });
      pending.current = null;
      version.current += 1;
      const cards = deck.cards.map((item) => item.cardId === saved.cardId
        ? { ...item, state: saved.state, markedAt: saved.markedAt } : item);
      const progress = saved.deck;
      setData((current) => ({
        ...current,
        decks: current.decks.map((item) => item.deckId === progress.deckId ? { ...item, ...progress } : item),
        deck: current.deck?.deckId === progress.deckId ? { ...current.deck, ...progress, cards } : current.deck,
      }));
      show(nextIndex(cards, index));
    } catch (problem) {
      if (recoverFamilyAccess(problem)) return;
      if (problem instanceof ClientApiError && problem.code === "NOT_FOUND") window.location.reload();
      else setError("save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="vocab-head">
        <h1>{vm.title}</h1>
        <p>{vm.intro}</p>
      </div>
      {!deck || !card ? (
        <div className="card empty-card"><p>{vm.empty}</p></div>
      ) : (
        <>
          <ul className="vocab-decks" aria-label={vm.decks}>
            {data.decks.map((item) => (
              <li key={item.deckId}>
                <button type="button" aria-pressed={item.deckId === deck.deckId} onClick={() => openDeck(item.deckId)}>
                  <span className="vocab-emoji" aria-hidden="true">{item.emoji}</span>
                  <strong>{item.title[locale]}</strong>
                  <small>
                    {item.markedCount === 0 ? vm.deckUnstarted(item.totalCount)
                      : vm.deckMeta(item.sampleTerms.join(", "), item.totalCount)}
                  </small>
                  {item.markedCount > 0 && (
                    <span className="sr-only">{vm.remembered(item.rememberedCount, item.totalCount)}</span>
                  )}
                  <span className="home-bar" aria-hidden="true">
                    <i style={{ width: `${(item.rememberedCount / item.totalCount) * 100}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {error === "load" && <p className="field-error vocab-message" role="alert">{vm.loadFailed}</p>}

          <div className="vocab-study">
            <section aria-label={card.term}>
              <Flashcard card={card} deck={deck} index={index} flipped={flipped} locale={locale}
                onFlip={() => setFlipped((value) => !value)} onListen={() => audio.play(card)} />
              <p className="vocab-audio-note" role="status">{audio.failed ? vm.noAudio : ""}</p>
              <div className="vocab-actions">
                <button type="button" className="button button-line" disabled={busy}
                  aria-pressed={card.state === "NEEDS_PRACTICE"} onClick={() => mark("NEEDS_PRACTICE")}>
                  <Icon name="retry" />{vm.needsPractice}
                </button>
                <button type="button" className="button button-primary" disabled={busy}
                  aria-pressed={card.state === "REMEMBERED"} onClick={() => mark("REMEMBERED")}>
                  <Icon name="check" />{vm.remember}
                </button>
              </div>
              {error === "save" && <p className="field-error vocab-message" role="alert">{vm.saveFailed}</p>}
              {deck.rememberedCount === deck.totalCount && (
                <p className="vocab-message" role="status">{vm.allRemembered}</p>
              )}
            </section>

            <section className="card vocab-list">
              <div className="vocab-list-head">
                <h2>{vm.wholeDeck(deck.title[locale])}</h2>
                <span>{vm.remembered(deck.rememberedCount, deck.totalCount)}</span>
              </div>
              <ul>
                {deck.cards.map((item, position) => (
                  <li key={item.cardId}>
                    <button type="button" className="vocab-row" aria-current={item.cardId === card.cardId}
                      onClick={() => show(position)}>
                      <strong lang="en">{item.term}</strong>
                      <span lang="vi">{item.meaning}</span>
                      {item.state ? (
                        <span className={item.state === "REMEMBERED" ? undefined : "vocab-again"}>
                          <Icon name={item.state === "REMEMBERED" ? "check" : "retry"} />
                          <span className="sr-only">
                            {item.state === "REMEMBERED" ? vm.markRemembered : vm.markPractice}
                          </span>
                        </span>
                      ) : <span />}
                    </button>
                    <button type="button" className="vocab-speak" aria-label={vm.listenTo(item.term)}
                      onClick={() => audio.play(item)}>
                      <Icon name="sound" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}
    </>
  );
}

/** English term and pronunciation in front; Vietnamese meaning and bilingual example behind. */
function Flashcard({ card, deck, index, flipped, locale, onFlip, onListen }: {
  card: VocabularyCardView;
  deck: VocabularyDeckView;
  index: number;
  flipped: boolean;
  locale: Locale;
  onFlip: () => void;
  onListen: () => void;
}) {
  const vm = vocabularyMessages[locale];
  const label = vm.cardOf(index + 1, deck.cards.length);
  return (
    // The buttons on each face flip the card from the keyboard; tapping anywhere is a shortcut.
    <div key={card.cardId} className={`vocab-flash${flipped ? " is-flipped" : ""}`} onClick={onFlip}>
      <div className="vocab-flash-inner">
        <div className="vocab-face vocab-front" inert={flipped}>
          <button type="button" className="vocab-turn"><span>{label}</span></button>
          <span className="vocab-term" lang="en">{card.term}</span>
          <span className="vocab-ipa">{card.pronunciation}</span>
          <button type="button" className="button vocab-listen" onClick={(event) => {
            event.stopPropagation();
            onListen();
          }}>
            <Icon name="sound" />{vm.listen}
          </button>
        </div>
        <div className="vocab-face vocab-back" inert={!flipped}>
          <button type="button" className="vocab-turn"><span>{label}</span></button>
          <span className="vocab-meaning" lang="vi">{card.meaning}</span>
          <p className="vocab-example">
            <span lang="en">{card.example.en}</span><br />
            <span lang="vi">{card.example.vi}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
