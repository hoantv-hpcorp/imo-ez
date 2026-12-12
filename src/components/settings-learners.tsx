"use client";

import { useRef, useState } from "react";
import { settingsMessages } from "@/lib/settings-messages";
import { AddLearnerDialog } from "./add-learner-dialog";
import { Icon } from "./icons";
import { LearnerEdit } from "./learner-edit";
import { usePreview } from "./preview-context";

/** **Các con**: every learner profile, with add and edit for both family roles. */
export function SettingsLearners({ joined }: { joined: Record<string, string> }) {
  const { locale, m, learners } = usePreview();
  const text = settingsMessages[locale];
  const addDialog = useRef<HTMLDialogElement>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const edited = learners.find((learner) => learner.id === editing);
  const month = new Intl.DateTimeFormat(locale, { month: "numeric", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" });

  return (
    <section className="card settings-card" aria-labelledby="settings-learners-title">
      <div className="settings-card-title">
        <h2 id="settings-learners-title">{text.children}</h2>
        <button type="button" className="button button-soft button-sm" onClick={() => addDialog.current?.showModal()}>
          <Icon name="plus" />{text.addChild}
        </button>
      </div>
      <ul className="settings-rows">
        {learners.map((learner) => (
          <li key={learner.id} className="settings-row">
            <span className={`settings-face tint-${learner.tone}`} aria-hidden="true">{learner.avatar}</span>
            <div className="settings-row-copy">
              <strong>{learner.name}</strong>
              <span>
                {m.grade} {learner.grade}
                {joined[learner.id] ? ` · ${text.since(month.format(new Date(joined[learner.id])))}` : ""}
              </span>
            </div>
            <button type="button" className="button button-line button-sm" aria-label={text.editFor(learner.name)}
              onClick={() => { setEditing(learner.id); editDialog.current?.showModal(); }}>{text.edit}</button>
          </li>
        ))}
      </ul>
      <AddLearnerDialog ref={addDialog} />
      <dialog ref={editDialog} className="modal settings-dialog" aria-label={edited ? text.editFor(edited.name) : text.edit}
        onClose={() => setEditing(null)}>
        {edited && <LearnerEdit key={edited.id} learner={edited} onDone={() => editDialog.current?.close()} />}
      </dialog>
    </section>
  );
}
