"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Plays a judgement change one step at a time: the question leaves the filtered list,
 * then the tab counts, the topic summary and the total score update and flash.
 * Each of those keeps its previous value until its own step.
 */

export type ReviewTopic = { topic: string; correctCount: number; totalCount: number };

export type ReviewStats = {
  neededCount: number;
  overrideCount: number;
  topics: ReviewTopic[];
  effectiveCents: number;
  deltaCents: number;
};

export type ReviewChange = {
  questionId: string;
  leavesList: boolean;
  neededChanged: boolean;
  overridesChanged: boolean;
  changedTopic: string | null;
  scoreChanged: boolean;
};

type Flash = {
  needed?: boolean;
  overrides?: boolean;
  topics?: string[];
  score?: boolean;
};

type Sequence = {
  leaving: string[];
  held: { tabs?: ReviewStats; topics?: ReviewStats; score?: ReviewStats };
  flash: Flash;
};

const IDLE: Sequence = { leaving: [], held: {}, flash: {} };

// Keep the leave timings in step with the .review-qslot transitions in workspace.css.
const LEAVE_MS = 1000;
const STAY_MS = 150;
const STEP_MS = 500;
const FLASH_MS = 1200;

export function useReviewChangeSequence(current: ReviewStats) {
  const [sequence, setSequence] = useState<Sequence>(IDLE);
  const timers = useRef<number[]>([]);
  // Steps that have not played yet, kept so a quick second click does not drop them.
  const pending = useRef({ needed: false, overrides: false, topics: new Set<string>(), score: false });

  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const reset = useCallback(() => {
    clearTimers();
    pending.current = { needed: false, overrides: false, topics: new Set(), score: false };
    setSequence(IDLE);
  }, [clearTimers]);

  const play = useCallback((change: ReviewChange) => {
    clearTimers();
    const queue = pending.current;
    queue.needed ||= change.neededChanged;
    queue.overrides ||= change.overridesChanged;
    queue.score ||= change.scoreChanged;
    if (change.changedTopic) queue.topics.add(change.changedTopic);

    setSequence((prev) => ({
      leaving: change.leavesList
        ? [...prev.leaving.filter((id) => id !== change.questionId), change.questionId]
        : prev.leaving.filter((id) => id !== change.questionId),
      held: {
        tabs: prev.held.tabs ?? current,
        topics: prev.held.topics ?? current,
        score: prev.held.score ?? current,
      },
      flash: {},
    }));

    let at = change.leavesList ? LEAVE_MS : STAY_MS;
    const schedule = (delay: number, run: () => void) => {
      timers.current.push(window.setTimeout(run, delay));
    };

    const tabs = { needed: queue.needed, overrides: queue.overrides };
    schedule(at, () => {
      queue.needed = false;
      queue.overrides = false;
      setSequence((prev) => ({
        leaving: [],
        held: { ...prev.held, tabs: undefined },
        flash: { ...prev.flash, ...tabs },
      }));
    });
    if (tabs.needed || tabs.overrides) at += STEP_MS;

    const topics = [...queue.topics];
    schedule(at, () => {
      queue.topics.clear();
      setSequence((prev) => ({
        ...prev,
        held: { ...prev.held, topics: undefined },
        flash: { ...prev.flash, topics },
      }));
    });
    if (topics.length > 0) at += STEP_MS;

    const score = queue.score;
    schedule(at, () => {
      queue.score = false;
      setSequence((prev) => ({
        ...prev,
        held: { ...prev.held, score: undefined },
        flash: { ...prev.flash, score },
      }));
    });
    schedule(at + FLASH_MS, () => setSequence((prev) => ({ ...prev, flash: {} })));
  }, [clearTimers, current]);

  const tabStats = sequence.held.tabs ?? current;
  const scoreStats = sequence.held.score ?? current;

  return {
    leaving: sequence.leaving,
    flash: sequence.flash,
    neededCount: tabStats.neededCount,
    overrideCount: tabStats.overrideCount,
    topics: (sequence.held.topics ?? current).topics,
    effectiveCents: scoreStats.effectiveCents,
    deltaCents: scoreStats.deltaCents,
    play,
    reset,
  };
}
