"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Brand, LanguageSwitch } from "./branding";
import { Icon } from "./icons";
import { usePreview } from "./preview-context";
import { FieldError } from "./ui-states";
import { ClientApiError, recoverFamilyAccess } from "@/lib/client-api";
import { authMessages } from "@/lib/auth-messages";
import { familyMessages } from "@/lib/family-messages";

const grades = [1, 2, 3, 4, 5];
const characters = new Intl.Segmenter("vi", { granularity: "grapheme" });

function nicknameKey(name: string) {
  return name.trim().toLocaleLowerCase("vi").normalize("NFC");
}

export function FamilyPicker({ existingFamilyNotice = false }: { existingFamilyNotice?: boolean }) {
  const { locale, m, learners, live, notices, addLearner } = usePreview();
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const gradeField = useRef<HTMLSelectElement>(null);
  const [errors, setErrors] = useState<{ name?: string; grade?: string; request?: string }>({});
  const [saving, setSaving] = useState(false);
  const key = useRef<{ name: string; grade: number; value: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("nickname") ?? "").trim().normalize("NFC");
    const grade = Number(fields.get("grade"));
    let nameError;
    if (!name) nameError = m.nicknameMissing;
    else if ([...characters.segment(name)].length > 20) nameError = m.nicknameLong;
    else if (learners.some((learner) => nicknameKey(learner.name) === nicknameKey(name))) nameError = m.nicknameDuplicate;
    const gradeError = grades.includes(grade) ? undefined : m.gradeMissing;
    setErrors({ name: nameError, grade: gradeError });

    if (nameError || gradeError) {
      (nameError ? nameField : gradeField).current?.focus();
      return;
    }

    if (key.current?.name !== name || key.current.grade !== grade) key.current = { name, grade, value: crypto.randomUUID() };
    setSaving(true);
    try {
      await addLearner(name, grade, key.current.value);
      key.current = null;
      form.reset();
      dialog.current?.close();
    } catch (failure) {
      if (recoverFamilyAccess(failure)) return;
      const nameIssue = failure instanceof ClientApiError ? failure.fields?.nickname : undefined;
      if (nameIssue === "NICKNAME_DUPLICATE") {
        setErrors({ name: m.nicknameDuplicate });
        nameField.current?.focus();
      } else setErrors({ request: authMessages[locale].recovery });
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="family-screen">
      <div className="family-content">
        <LanguageSwitch locale={locale} />
        <Brand />
        <h1>{m.familyTitle}</h1>
        {live && existingFamilyNotice && <p role="status">{familyMessages[locale].alreadyJoined}</p>}
        {live && notices.promoted && <p role="status">{familyMessages[locale].promoted}</p>}
        {live && notices.transferOffered && <p role="status">
          {familyMessages[locale].transferReceived}{" "}
          <Link className="button button-line" href="/settings">{authMessages[locale].settings}</Link>
        </p>}
        <p className="family-prompt">{learners.length ? m.familyPrompt : m.emptyFamily}</p>
        <ul className="learner-cards">
          {learners.map((learner) => (
            <li key={learner.id}>
              <Link href={`/learn/${learner.id}`} className="learner-card">
                <span className={`learner-face tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
                <strong>{learner.name}</strong>
                <span className="learner-grade">{m.grade} {learner.grade}</span>
                {learner.progress && <span className="learner-progress">
                  <span className="pill tint-sun" aria-label={`${learner.progress.studyDays} ${m.studyDays}`}><span aria-hidden="true">🔥 {learner.progress.studyDays}</span></span>
                  <span className="pill tint-leaf" aria-label={`${learner.progress.stars} ${m.stars}`}><span aria-hidden="true">★ {learner.progress.stars}</span></span>
                </span>}
              </Link>
            </li>
          ))}
          <li><button type="button" className="learner-card add-learner" onClick={() => dialog.current?.showModal()}>
            <span className="learner-face"><Icon name="plus" /></span><strong>{m.addLearner}</strong>
          </button></li>
        </ul>
        <Link className="button family-parent" href={learners.length ? `/parent/${learners[0].id}/overview` : "/settings"}>
          <Icon name="users" />{m.parentMode}
        </Link>
        {!live && <p className="sample-note">{m.sampleOnly}</p>}
      </div>

      <dialog ref={dialog} className="modal" aria-labelledby="add-learner-title" onClose={() => setErrors({})}>
        <h2 id="add-learner-title">{m.addTitle}</h2>
        <form noValidate onSubmit={submit}>
          <div className="fields">
            <label className="field" htmlFor="nickname">{m.nickname}</label>
            <input id="nickname" className="input" name="nickname" ref={nameField} required
              aria-invalid={Boolean(errors.name)} aria-describedby="nickname-hint nickname-error" autoComplete="off"
              onChange={() => setErrors((current) => ({ ...current, name: undefined }))} />
            <small id="nickname-hint">{m.nicknameHint}</small>
            <FieldError id="nickname-error" message={errors.name} />
          </div>
          <div className="fields">
            <label className="field" htmlFor="grade">{m.grade}</label>
            <select id="grade" className="input" name="grade" ref={gradeField} required
              aria-invalid={Boolean(errors.grade)} aria-describedby="grade-error" defaultValue=""
              onChange={() => setErrors((current) => ({ ...current, grade: undefined }))}>
              <option value="">{m.chooseGrade}</option>
              {grades.map((grade) => <option key={grade} value={grade}>{m.grade} {grade}</option>)}
            </select>
            <FieldError id="grade-error" message={errors.grade} />
          </div>
          <FieldError id="save-learner-error" message={errors.request} />
          <div className="modal-actions">
            <button type="button" className="button button-line" disabled={saving} onClick={() => dialog.current?.close()}>{m.cancel}</button>
            <button type="submit" className="button button-primary" disabled={saving}>{m.addProfile}</button>
          </div>
        </form>
      </dialog>
    </main>
  );
}
