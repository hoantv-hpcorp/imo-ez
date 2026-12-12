"use client";

import { useState, type FormEvent } from "react";
import { authMessages } from "@/lib/auth-messages";
import { ClientApiError, recoverFamilyAccess } from "@/lib/client-api";
import { usePreview, type Learner } from "./preview-context";
import { FieldError } from "./ui-states";

export function LearnerEdit({ learner, onDone }: { learner: Learner; onDone: () => void }) {
  const { locale, m, editLearner } = usePreview();
  const text = authMessages[locale];
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ nickname?: string; grade?: string; request?: string }>({});

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const data = new FormData(event.currentTarget);
    setErrors({});
    setSaving(true);
    try {
      await editLearner(learner.id, String(data.get("nickname") ?? ""), Number(data.get("grade")));
      onDone();
    } catch (failure) {
      if (recoverFamilyAccess(failure)) return;
      const fields = failure instanceof ClientApiError ? failure.fields : undefined;
      const nicknameMessages: Record<string, string> = {
        NICKNAME_REQUIRED: m.nicknameMissing,
        NICKNAME_TOO_LONG: m.nicknameLong,
        NICKNAME_DUPLICATE: m.nicknameDuplicate,
      };
      setErrors({
        nickname: fields?.nickname ? nicknameMessages[fields.nickname] : undefined,
        grade: fields?.grade ? m.gradeMissing : undefined,
        request: fields ? undefined : text.recovery,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <h2>{text.editProfile}</h2>
      <form className="auth-fields" onSubmit={save}>
        <label htmlFor="edit-nickname">{m.nickname}</label>
        <input className="input" id="edit-nickname" name="nickname" defaultValue={learner.name} required
          aria-describedby="edit-name-error" aria-invalid={!!errors.nickname} />
        <FieldError id="edit-name-error" message={errors.nickname} />
        <label htmlFor="edit-grade">{m.grade}</label>
        <select className="input" id="edit-grade" name="grade" defaultValue={learner.grade}
          aria-describedby="edit-grade-error" aria-invalid={!!errors.grade}>
          {[1, 2, 3, 4, 5].map((grade) => <option key={grade} value={grade}>{m.grade} {grade}</option>)}
        </select>
        <FieldError id="edit-grade-error" message={errors.grade} />
        <FieldError id="edit-profile-error" message={errors.request} />
        <div className="modal-actions">
          <button className="button button-line" type="button" disabled={saving} onClick={onDone}>{m.cancel}</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? text.checking : text.saveProfile}</button>
        </div>
      </form>
    </>
  );
}
