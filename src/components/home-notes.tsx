"use client";

import { useRef, useState } from "react";
import { ClientApiError, mutate, recoverFamilyAccess } from "@/lib/client-api";
import type { Locale } from "@/lib/messages";
import { formatPaperTitle, type HomeNote } from "@/lib/paper-types";
import { retryMessages } from "@/lib/retry-messages";
import { Icon } from "./icons";

export function HomeNotes({ learnerId, locale, initialNotes }: {
  learnerId: string;
  locale: Locale;
  initialNotes: HomeNote[];
}) {
  const rm = retryMessages[locale];
  const [notes, setNotes] = useState(initialNotes);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  async function remove(noteId: string) {
    setBusyId(noteId);
    setFailedId(null);
    try {
      await mutate(`/api/learners/${learnerId}/notes/${noteId}`, {}, { method: "DELETE" });
      // Keep keyboard focus in the list after the button disappears.
      heading.current?.focus();
      setNotes((current) => current.filter((note) => note.noteId !== noteId));
    } catch (error) {
      if (recoverFamilyAccess(error)) return;
      if (!(error instanceof ClientApiError || error instanceof TypeError)) throw error;
      setFailedId(noteId);
    } finally {
      setBusyId(null);
    }
  }

  if (notes.length === 0) return null;

  return (
    <section className="home-notes" aria-labelledby="home-notes-title">
      <h2 id="home-notes-title" ref={heading} tabIndex={-1}>{rm.homeNoteHeading}</h2>
      <ul>
        {notes.map((note) => (
          <li key={note.noteId} className="home-note">
            <span className="home-note-icon" aria-hidden="true"><Icon name="mail" /></span>
            <div className="home-note-copy">
              <h3>{formatPaperTitle(note.paper, locale)}</h3>
              <p id={`home-note-${note.noteId}`}>{note.text}</p>
              {failedId === note.noteId && <p className="field-error" role="alert">{rm.homeNoteDeleteFailed}</p>}
            </div>
            <button type="button" className="home-note-delete" aria-label={rm.homeNoteDelete}
              title={rm.homeNoteDelete} aria-describedby={`home-note-${note.noteId}`}
              disabled={busyId !== null} onClick={() => remove(note.noteId)}>
              <Icon name="trash" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
