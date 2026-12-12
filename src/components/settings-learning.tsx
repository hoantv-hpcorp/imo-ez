"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { settingsMessages } from "@/lib/settings-messages";
import { aiLanguages, type AiLanguage, type LearnerSettingsView } from "@/lib/settings-types";
import type { Learner } from "./preview-context";
import { usePreview } from "./preview-context";

/** Daily goal, Practice hints, VI translation and AI language for the selected child (FR-34). */
export function SettingsLearning({ learner, onSelect }: { learner: Learner; onSelect: (id: string) => void }) {
  const { locale, learners } = usePreview();
  const text = settingsMessages[locale];

  return (
    <section className="card settings-card" aria-labelledby="settings-learning-title">
      <div className="settings-card-title">
        <h2 id="settings-learning-title">{text.learningFor(learner.name)}</h2>
        {learners.length > 1 && <div className="settings-seg" role="group" aria-label={text.chooseLearner}>
          {learners.map((option) => (
            <button key={option.id} type="button" aria-pressed={option.id === learner.id}
              onClick={() => onSelect(option.id)}>{option.name}</button>
          ))}
        </div>}
      </div>
      <LearningFields key={learner.id} learnerId={learner.id} />
    </section>
  );
}

function LearningFields({ learnerId }: { learnerId: string }) {
  const { locale } = usePreview();
  const text = settingsMessages[locale];
  const path = `/api/learners/${learnerId}/settings`;
  const [settings, setSettings] = useState<LearnerSettingsView | null>(null);
  const [goal, setGoal] = useState("");
  const [goalError, setGoalError] = useState("");
  const [status, setStatus] = useState<"loadFailed" | "saveFailed" | "saved" | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const show = useCallback((latest: LearnerSettingsView) => {
    setSettings(latest);
    setGoal(String(latest.pendingGoal?.dailyGoal ?? latest.dailyGoal));
  }, []);

  const load = useCallback(() => readApi<LearnerSettingsView>(path).then(show, (failure) => {
    if (!recoverFamilyAccess(failure)) setStatus("loadFailed");
  }), [path, show]);

  useEffect(() => { void load(); }, [load]);

  async function save(change: Partial<Pick<LearnerSettingsView, "dailyGoal" | "viEnabled" | "practiceHintsEnabled" | "aiLanguage">>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setStatus(null);
    try {
      show(await mutate<LearnerSettingsView>(path, change, { method: "PATCH" }));
      setStatus("saved");
    } catch (failure) {
      if (recoverFamilyAccess(failure)) return;
      if (failure instanceof ClientApiError && failure.fields?.dailyGoal) setGoalError(text.goalInvalid);
      else setStatus("saveFailed");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function saveGoal() {
    if (!settings) return;
    const value = Number(goal);
    if (!Number.isInteger(value) || value < 1 || value > 30) {
      setGoalError(text.goalInvalid);
      return;
    }
    setGoalError("");
    if (value !== (settings.pendingGoal?.dailyGoal ?? settings.dailyGoal)) void save({ dailyGoal: value });
  }

  if (!settings) {
    return status === "loadFailed"
      ? <div className="settings-message" role="alert">
          <p>{text.loadFailed}</p>
          <button type="button" className="button button-line button-sm" onClick={() => { setStatus(null); void load(); }}>{text.retry}</button>
        </div>
      : <p className="settings-message" role="status">{text.loading}</p>;
  }

  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", timeZone: "UTC" });
  const toggle = (name: "practiceHintsEnabled" | "viEnabled", label: string, help: string) => (
    <div className="settings-row">
      <div className="settings-row-copy">
        <strong id={`${name}-label`}>{label}</strong>
        <span id={`${name}-help`}>{help}</span>
      </div>
      <button type="button" role="switch" className="settings-switch" aria-checked={settings[name]}
        aria-labelledby={`${name}-label`} aria-describedby={`${name}-help`} disabled={saving}
        onClick={() => void save({ [name]: !settings[name] })} />
    </div>
  );

  return (
    <div className="settings-rows">
      <div className="settings-row">
        <div className="settings-row-copy">
          <strong>{text.goal}</strong>
          <span>{text.goalHelp}</span>
          {settings.pendingGoal && <span className="settings-pending">
            {text.goalPending(settings.pendingGoal.dailyGoal,
              date.format(new Date(`${settings.pendingGoal.effectiveStudyDate}T00:00:00Z`)))}
          </span>}
          {goalError && <span className="field-error" id="daily-goal-error" role="alert">{goalError}</span>}
        </div>
        <input className="input settings-goal" type="number" inputMode="numeric" min={1} max={30} step={1} value={goal}
          aria-label={text.goalLabel} aria-invalid={Boolean(goalError)} aria-describedby={goalError ? "daily-goal-error" : undefined}
          onChange={(event) => { setGoal(event.currentTarget.value); setGoalError(""); }}
          onBlur={saveGoal}
          onKeyDown={(event) => { if (event.key === "Enter") saveGoal(); }} />
      </div>
      {toggle("practiceHintsEnabled", text.hints, text.hintsHelp)}
      {toggle("viEnabled", text.translation, text.translationHelp)}
      <p className="settings-note">{text.nextAttempt}</p>
      <div className="settings-row">
        <div className="settings-row-copy">
          <strong id="ai-language-label">{text.aiLanguage}</strong>
          <span>{text.aiLanguageHelp}</span>
        </div>
        <select className="input settings-language" aria-labelledby="ai-language-label" value={settings.aiLanguage}
          disabled={saving} onChange={(event) => void save({ aiLanguage: event.currentTarget.value as AiLanguage })}>
          {aiLanguages.map((language) => <option key={language} value={language}>{text.aiLanguages[language]}</option>)}
        </select>
      </div>
      <p className={status === "saveFailed" ? "field-error" : "settings-note"} role="status">
        {status === "saveFailed" ? text.saveFailed : status === "saved" ? text.saved : ""}
      </p>
    </div>
  );
}
