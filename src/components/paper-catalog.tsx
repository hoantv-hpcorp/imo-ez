"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { paperMessages } from "@/lib/paper-messages";
import {
  formatPaperTitle,
  formatPoints,
  roundLabel,
  timedModesEnabled,
  type AttemptModeValue,
  type AttemptStartResponse,
  type CatalogPaperCard,
  type CompletionFilter,
  type LearnerCatalog,
} from "@/lib/paper-types";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";
import { LoadingNotice, RecoveryNotice } from "./ui-states";

const coverTones = ["sky", "leaf", "sun", "plum"] as const;

function coverToneFor(card: CatalogPaperCard, index: number) {
  const seed = (card.number ?? index + 1) + (card.round === "HEAT" ? 1 : 0);
  return coverTones[seed % coverTones.length];
}

function buildCatalogUrl(
  learnerId: string,
  filters: { query: string; source: string; year: string; completion: CompletionFilter },
) {
  const params = new URLSearchParams();
  if (filters.query.trim()) params.set("query", filters.query.trim());
  if (filters.source) params.set("source", filters.source);
  if (filters.year) params.set("year", filters.year);
  params.set("completion", filters.completion);
  return `/api/learners/${learnerId}/papers?${params.toString()}`;
}

export function PaperCatalog({
  learnerId,
  learnerGrade,
  initialCatalog,
  startPaperId,
}: {
  learnerId: string;
  learnerGrade: number;
  initialCatalog?: LearnerCatalog;
  startPaperId?: string;
}) {
  const router = useRouter();
  const { locale, m } = usePreview();
  const pm = paperMessages[locale];

  const [catalog, setCatalog] = useState<LearnerCatalog | null>(initialCatalog ?? null);
  const [loading, setLoading] = useState(!initialCatalog);
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState("");

  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [year, setYear] = useState("");
  const [completion, setCompletion] = useState<CompletionFilter>("ALL");

  const [selectedCard, setSelectedCard] = useState<CatalogPaperCard | null>(null);
  const [selectedMode, setSelectedMode] = useState<AttemptModeValue>("PRACTICE");
  const [showElapsed, setShowElapsed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");

  const searchInputRef = useRef<HTMLInputElement>(null);
  const startDialogRef = useRef<HTMLDialogElement>(null);
  const startKeyRef = useRef("");
  const requestSeqRef = useRef(0);
  const skipFirstEffectRef = useRef(Boolean(initialCatalog));

  async function fetchCatalog(nextFilters: {
    query: string;
    source: string;
    year: string;
    completion: CompletionFilter;
  }) {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(false);
    try {
      const data = await readApi<LearnerCatalog>(buildCatalogUrl(learnerId, nextFilters));
      if (seq !== requestSeqRef.current) return;
      setCatalog(data);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (seq !== requestSeqRef.current) return;
      setLoadError(true);
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (skipFirstEffectRef.current) {
      skipFirstEffectRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchCatalog({ query, source, year, completion });
    }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learnerId, query, source, year, completion]);

  function clearAllFilters() {
    setQuery("");
    setSource("");
    setYear("");
    setCompletion("ALL");
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  function openStartChooser(card: CatalogPaperCard) {
    setNotice("");
    setSelectedCard(card);
    setSelectedMode("PRACTICE");
    setShowElapsed(false);
    setStartError("");
    startKeyRef.current = crypto.randomUUID();
    startDialogRef.current?.showModal();
  }

  function selectModeChoice(mode: AttemptModeValue) {
    if (mode !== selectedMode) {
      setSelectedMode(mode);
      startKeyRef.current = crypto.randomUUID();
      setStartError("");
    }
  }

  function toggleElapsedChoice(checked: boolean) {
    setShowElapsed(checked);
    startKeyRef.current = crypto.randomUUID();
    setStartError("");
  }

  async function beginAttempt() {
    if (!selectedCard || starting) return;
    setStarting(true);
    setStartError("");
    try {
      const started = await mutate<AttemptStartResponse>(
        "/api/attempts",
        {
          learnerId,
          paperId: selectedCard.paperId,
          mode: selectedMode,
          ...(timedModesEnabled && selectedMode === "PRACTICE" ? { showElapsed } : {}),
        },
        { key: startKeyRef.current },
      );
      startDialogRef.current?.close();
      router.push(`/attempts/${started.attemptId}`);
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (error instanceof ClientApiError && error.code === "PAPER_LOCKED") {
        startDialogRef.current?.close();
        setSelectedCard(null);
        setNotice(pm.paperJustLocked);
        void fetchCatalog({ query, source, year, completion });
      } else {
        setStartError(pm.startFailed);
      }
    } finally {
      setStarting(false);
    }
  }

  // A Home suggestion links here with the paper to start. Drop the parameter so that reloading
  // or coming back does not reopen the chooser.
  useEffect(() => {
    if (!startPaperId) return;
    const card = initialCatalog?.groups.flatMap((group) => group.papers).find((item) => item.paperId === startPaperId);
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (card && !card.locked && !card.openAttempt) openStartChooser(card);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startPaperId]);

  if (!catalog && loading) {
    return <LoadingNotice label={m.loading} />;
  }

  if (!catalog && loadError) {
    return (
      <RecoveryNotice
        title={pm.catalogError}
        retry={{
          label: m.tryAgain,
          run: () => void fetchCatalog({ query, source, year, completion }),
        }}
      />
    );
  }

  if (!catalog || catalog.emptyReason === "NO_GRADE_PAPERS") {
    return (
      <section className="card catalog-empty-card">
        <h2>{pm.noGradePapers(catalog?.grade ?? learnerGrade)}</h2>
        <div>
          <Link className="button button-line" href={`/learn/${learnerId}`}>
            {pm.backToHome}
          </Link>
        </div>
      </section>
    );
  }

  const canMock = Boolean(selectedCard && selectedCard.durationMinutes != null && selectedCard.availableModes.includes("MOCK"));

  return (
    <div className="catalog-view">
      <p className="catalog-subtitle">{pm.catalogSummary(catalog.totalPapers, catalog.grade, catalog.submittedPapers)}</p>

      <div className="catalog-toolbar">
        <div className="catalog-search">
          <Icon name="search" />
          <input
            ref={searchInputRef}
            className="input"
            type="search"
            value={query}
            aria-label={pm.searchLabel}
            placeholder={pm.searchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        <div className="catalog-chips" role="group" aria-label={pm.sourceGroupLabel}>
          <button
            type="button"
            className={`catalog-chip${source === "" ? " on" : ""}`}
            aria-pressed={source === ""}
            onClick={() => setSource("")}
          >
            {pm.allSources}
          </button>
          {catalog.sources.map((code) => (
            <button
              key={code}
              type="button"
              className={`catalog-chip${source === code ? " on" : ""}`}
              aria-pressed={source === code}
              onClick={() => setSource(code)}
            >
              {code}
            </button>
          ))}
        </div>

        <select
          className="input catalog-year"
          value={year}
          aria-label={pm.yearLabel}
          onChange={(event) => setYear(event.target.value)}
        >
          <option value="">{pm.allYears}</option>
          {catalog.years.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
        </select>

        <span className="catalog-spacer" />

        <div className="catalog-seg" role="group" aria-label={pm.statusGroupLabel}>
          {(
            [
              ["UNSUBMITTED", pm.statusUnsubmitted],
              ["SUBMITTED", pm.statusSubmitted],
              ["ALL", pm.statusAll],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={completion === value ? "on" : undefined}
              aria-pressed={completion === value}
              onClick={() => setCompletion(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <RecoveryNotice title={notice} />
      )}

      {loadError && (
        <RecoveryNotice
          title={pm.catalogError}
          retry={{
            label: m.tryAgain,
            run: () => void fetchCatalog({ query, source, year, completion }),
          }}
        />
      )}

      {catalog.emptyReason === "NO_FILTER_MATCH" ? (
        <section className="card catalog-empty-card">
          <h2 role="status">{pm.noFilterMatch}</h2>
          <div>
            <button type="button" className="button button-line" onClick={clearAllFilters}>
              {pm.clearFilters}
            </button>
          </div>
        </section>
      ) : (
        catalog.groups.map((group) => {
          const groupTitle = roundLabel(group.round, locale, false);
          return (
            <section
              key={group.round ?? "UNCLASSIFIED"}
              className="paper-group"
              aria-label={groupTitle}
            >
              <div className="paper-group-head">
                <h2>{groupTitle}</h2>
                <span className="pill tint-paper">{pm.groupCount(group.papers.length)}</span>
                <span className="paper-group-line" aria-hidden="true" />
              </div>

              <div className="catalog-grid">
                {group.papers.map((card, index) => {
                  const tone = coverToneFor(card, index);
                  const title = formatPaperTitle(card, locale);
                  const coverNo = card.number != null ? String(card.number).padStart(2, "0") : "•";
                  const open = card.openAttempt;
                  const lockedWithoutOpen = card.locked && !open;

                  return (
                    <article
                      key={card.paperId}
                      className={`paper-card card${lockedWithoutOpen ? " paper-card-locked" : ""}`}
                    >
                      <div className={`paper-cover paper-cover-${tone}`}>
                        <span className="paper-cover-no">{coverNo}</span>
                        <span className="paper-cover-src">{card.competitionCode} · {card.year}</span>
                      </div>

                      <h3>{title}</h3>

                      <div className="paper-meta">
                        {lockedWithoutOpen ? (
                          <span>
                            <Icon name="lock" />
                            {pm.lockedReason}
                          </span>
                        ) : (
                          <>
                            <span>
                              <Icon name="book" />
                              {pm.questionCount(card.questionCount)}
                            </span>
                            {card.durationMinutes != null && (
                              <span>
                                <Icon name="timer" />
                                {pm.durationMinutes(card.durationMinutes)}
                              </span>
                            )}
                            {card.submittedCount > 0 && (
                              <span>
                                <Icon name="retry" />
                                {pm.submittedTimes(card.submittedCount)}
                              </span>
                            )}
                            {card.locked && (
                              <span>
                                <Icon name="lock" />
                                {pm.lockedReason}
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      {open && card.submittedCount === 0 && card.questionCount > 0 && (
                        <div className="catalog-bar" aria-hidden="true">
                          <i style={{ width: `${Math.min(100, (open.answeredCount / card.questionCount) * 100)}%` }} />
                        </div>
                      )}

                      <div className="paper-foot">
                        {open ? (
                          <>
                            <span className="pill tint-sky">
                              {pm.inProgressStatus(open.answeredCount, card.questionCount)}
                            </span>
                            {card.assigned && <span className="pill tint-leaf">{pm.assignedBadge}</span>}
                            <span className="catalog-spacer" />
                            <Link className="button button-line button-sm" href={`/attempts/${open.attemptId}`}>
                              {pm.resumeAction}
                            </Link>
                          </>
                        ) : card.locked ? (
                          <span className="pill tint-paper">{pm.lockedBadge}</span>
                        ) : card.submittedCount > 0 ? (
                          <>
                            {card.assigned && <span className="pill tint-leaf">{pm.assignedBadge}</span>}
                            {card.bestScore != null && (
                              <div className="paper-best">
                                {pm.bestScoreLabel} <b>{formatPoints(card.bestScore)}</b>
                              </div>
                            )}
                            <div
                              className="paper-stars"
                              role="img"
                              aria-label={pm.starsEarnedLabel(card.starTiers)}
                            >
                              {[1, 2, 3].map((tier) => (
                                <span
                                  key={tier}
                                  className={`paper-star${tier <= card.starTiers ? " on" : ""}`}
                                >
                                  <Icon name="star" />
                                </span>
                              ))}
                            </div>
                            <span className="catalog-spacer" />
                            <button
                              type="button"
                              className="button button-soft button-sm"
                              onClick={() => openStartChooser(card)}
                            >
                              {pm.retakeAction}
                            </button>
                          </>
                        ) : (
                          <>
                            <span className={`pill ${card.assigned ? "tint-leaf" : "tint-paper"}`}>
                              {card.assigned ? pm.assignedBadge : pm.unstartedBadge}
                            </span>
                            <span className="catalog-spacer" />
                            <button
                              type="button"
                              className="button button-primary button-sm"
                              onClick={() => openStartChooser(card)}
                            >
                              {pm.startAction}
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })
      )}

      <dialog
        ref={startDialogRef}
        className="modal"
        aria-labelledby="start-mode-title"
        onClose={() => {
          if (!starting) setStartError("");
        }}
      >
        <h2 id="start-mode-title">
          {selectedCard ? formatPaperTitle(selectedCard, locale) : pm.chooseModeTitle}
        </h2>
        <p>{pm.chooseModePrompt}</p>

        <div className="mode-chooser-stack">
          <button
            type="button"
            className={`mode-card${selectedMode === "PRACTICE" ? " on" : ""}`}
            aria-pressed={selectedMode === "PRACTICE"}
            onClick={() => selectModeChoice("PRACTICE")}
          >
            <span className="mode-card-icon tint-leaf">
              <Icon name="bulb" />
            </span>
            <span>
              <strong>{pm.practiceTitle}</strong>
              <small>{pm.practiceDesc}</small>
            </span>
          </button>

          {!timedModesEnabled ? null : canMock && selectedCard?.durationMinutes != null ? (
            <button
              type="button"
              className={`mode-card${selectedMode === "MOCK" ? " on" : ""}`}
              aria-pressed={selectedMode === "MOCK"}
              onClick={() => selectModeChoice("MOCK")}
            >
              <span className="mode-card-icon tint-sky">
                <Icon name="timer" />
              </span>
              <span>
                <strong>{pm.mockTitle}</strong>
                <small>{pm.mockDesc(selectedCard.durationMinutes)}</small>
              </span>
            </button>
          ) : (
            <p className="mode-missing-note">{pm.missingMockDuration}</p>
          )}

          {timedModesEnabled && selectedMode === "PRACTICE" && (
            <label className="mode-timer-option">
              <input
                type="checkbox"
                checked={showElapsed}
                onChange={(event) => toggleElapsedChoice(event.target.checked)}
              />
              <span>{pm.showTimerOption}</span>
            </label>
          )}
        </div>

        {startError && (
          <p className="field-error mode-error" role="alert">
            {startError}
          </p>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="button button-line"
            disabled={starting}
            onClick={() => startDialogRef.current?.close()}
          >
            {pm.laterAction}
          </button>
          <button
            type="button"
            className="button button-primary"
            disabled={starting}
            onClick={() => void beginAttempt()}
          >
            {starting ? pm.startingAction : pm.startAction}
          </button>
        </div>
      </dialog>
    </div>
  );
}
