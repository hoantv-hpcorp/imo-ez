"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { authMessages } from "@/lib/auth-messages";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import type { LearnerSummary } from "@/lib/learner-input";
import { privacyMessages } from "@/lib/privacy-messages";
import { settingsMessages } from "@/lib/settings-messages";
import type { HistoryDeletionStatus } from "@/lib/settings-types";
import { useSignOut } from "./family-setup";
import { Icon } from "./icons";
import { usePreview, type Learner } from "./preview-context";

type Target = { kind: "history" | "profile"; learnerId: string; name: string; revision: number | null };

/** **Tài khoản & dữ liệu**: ADMIN export and deletion, plus sign-out for both roles. */
export function SettingsData({ learner }: { learner: Learner }) {
  const { locale, m, live, account } = usePreview();
  const text = settingsMessages[locale];
  const auth = authMessages[locale];
  const isAdmin = account?.role === "ADMIN";
  const router = useRouter();
  const { busy: signingOut, error: signOutFailed, signOut } = useSignOut(live);
  const dialog = useRef<HTMLDialogElement>(null);
  const idempotency = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [typed, setTyped] = useState("");
  const [phase, setPhase] = useState<"idle" | "deleting" | "checking">("idle");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  /** A changed role or lost membership reloads the page with what the account may do now. */
  function recover(failure: unknown) {
    if (recoverFamilyAccess(failure)) return true;
    if (failure instanceof ClientApiError && failure.code === "ADMIN_REQUIRED") {
      window.location.reload();
      return true;
    }
    return false;
  }

  async function download() {
    setExporting(true);
    setExportFailed(false);
    try {
      const response = await fetch("/api/family/export", { cache: "no-store" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new ClientApiError(body?.error?.code ?? "TEMPORARY_UNAVAILABLE");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1]
        ?? "imo-family.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (failure) {
      if (!recover(failure)) setExportFailed(true);
    } finally {
      setExporting(false);
    }
  }

  function open(kind: Target["kind"]) {
    setTarget({ kind, learnerId: learner.id, name: learner.name, revision: null });
    setTyped("");
    setProblem("");
    setDone("");
    setPhase("idle");
    dialog.current?.showModal();
  }

  async function latestRevision(learnerId: string) {
    const { lastDeletion } = await readApi<HistoryDeletionStatus>(`/api/learners/${learnerId}/history/deletion`);
    return lastDeletion?.historyRevision ?? 0;
  }

  /** After an uncertain response, ask whether the deletion committed before offering a retry. */
  async function committed({ kind, learnerId }: Target, before: number) {
    if (kind === "history") return await latestRevision(learnerId) > before;
    const learners = await readApi<LearnerSummary[]>("/api/learners");
    return !learners.some((item) => item.id === learnerId);
  }

  function finish({ kind, name }: Target) {
    if (kind === "profile") {
      window.location.replace("/settings");
      return;
    }
    dialog.current?.close();
    setDone(text.historyDone(name));
    router.refresh();
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || inFlight.current || typed.trim().normalize("NFC") !== target.name) return;
    inFlight.current = true;
    setProblem("");
    setPhase("deleting");
    let before = target.revision;
    try {
      // The revision seen before the first try tells an uncertain history deletion apart from an older one.
      if (before === null) {
        before = target.kind === "history" ? await latestRevision(target.learnerId) : 0;
        setTarget({ ...target, revision: before });
      }
      const path = `/api/learners/${target.learnerId}${target.kind === "history" ? "/history" : ""}`;
      const key = idempotency.current.get(path) ?? crypto.randomUUID();
      idempotency.current.set(path, key);
      await mutate(path, { nicknameConfirmation: typed.trim() }, { method: "DELETE", key });
      idempotency.current.delete(path);
      finish(target);
    } catch (failure) {
      if (recover(failure)) return;
      if (failure instanceof ClientApiError && failure.fields?.nicknameConfirmation) {
        setProblem(text.nameMismatch);
        return;
      }
      setPhase("checking");
      const deleted = before !== null && await committed(target, before).catch(() => false);
      if (deleted) finish(target);
      else setProblem(text.deleteFailed);
    } finally {
      inFlight.current = false;
      setPhase("idle");
    }
  }

  const title = target ? (target.kind === "history" ? text.historyTitle(target.name) : text.profileTitle(target.name)) : "";
  const working = phase !== "idle";

  return (
    <section className="card settings-card" aria-labelledby="settings-data-title">
      <div className="settings-card-title"><h2 id="settings-data-title">{m.accountAndData}</h2></div>
      <div className="settings-rows">
        {isAdmin && <>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>{text.exportTitle}</strong>
              <span>{text.exportHelp}</span>
              {exportFailed && <span className="field-error" role="alert">{text.exportFailed}</span>}
            </div>
            <button type="button" className="button button-line button-sm" disabled={exporting} onClick={() => void download()}>
              {exporting ? text.downloading : text.download}
            </button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong className="settings-danger">{text.historyTitle(learner.name)}</strong>
              <span>{text.historyHelp}</span>
            </div>
            <button type="button" className="button button-sm settings-danger" onClick={() => open("history")}>{text.deleteOpen}</button>
          </div>
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong className="settings-danger">{text.profileTitle(learner.name)}</strong>
              <span>{text.profileHelp(learner.name)}</span>
            </div>
            <button type="button" className="button button-sm settings-danger" onClick={() => open("profile")}>{text.deleteOpen}</button>
          </div>
        </>}
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{privacyMessages[locale].title}</strong>
            <span>{privacyMessages[locale].summary}</span>
          </div>
          <Link className="button button-line button-sm" href="/privacy">{privacyMessages[locale].open}</Link>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>{auth.signOut}</strong>
            <span>{m.signOutDevice}</span>
            {signOutFailed && <span className="field-error" role="alert">{auth.signOutError}</span>}
          </div>
          <button type="button" className="button button-line button-sm" disabled={signingOut} onClick={signOut}>
            <Icon name="logout" />{auth.signOut}
          </button>
        </div>
      </div>
      {done && <p className="settings-note" role="status">{done}</p>}

      <dialog ref={dialog} className="modal settings-dialog" aria-labelledby="delete-data-title"
        aria-describedby="delete-data-description" onCancel={(event) => { if (working) event.preventDefault(); }}>
        {target && <form onSubmit={confirm}>
          <h2 id="delete-data-title">{title}?</h2>
          <p id="delete-data-description">{target.kind === "history" ? text.historyDialog : text.profileDialog}</p>
          <div className="fields">
            <label className="field" htmlFor="delete-data-name">{text.confirmName(target.name)}</label>
            <input className="input" id="delete-data-name" autoComplete="off" required value={typed}
              onChange={(event) => { setTyped(event.currentTarget.value); setProblem(""); }} />
          </div>
          {phase === "checking" && <p role="status">{text.checking}</p>}
          {problem && <p className="field-error" role="alert">{problem}</p>}
          <div className="modal-actions">
            <button type="button" className="button button-line" disabled={working} onClick={() => dialog.current?.close()}>
              {m.cancel}
            </button>
            <button type="submit" className="button button-line settings-danger"
              disabled={working || typed.trim().normalize("NFC") !== target.name}>
              {working ? text.deleting : text.delete}
            </button>
          </div>
        </form>}
      </dialog>
    </section>
  );
}
