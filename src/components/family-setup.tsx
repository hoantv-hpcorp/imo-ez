"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { authMessages } from "@/lib/auth-messages";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { familyMessages } from "@/lib/family-messages";
import type { FamilyContext } from "@/lib/family";
import type { Locale } from "@/lib/messages";
import { Brand, LanguageSwitch } from "./branding";
import { Icon } from "./icons";

export function useSignOut(live = true) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError(false);
    if (!live) {
      window.location.replace("/login");
      return;
    }
    try {
      await mutate("/api/auth/sign-out", {});
      window.location.replace("/login");
    } catch (failure) {
      if (failure instanceof ClientApiError && failure.code === "AUTH_REQUIRED") {
        window.location.replace("/login");
        return;
      }
      setError(true);
      setBusy(false);
    }
  }

  return { busy, error, signOut };
}

export function SignOutButton({ locale, live = true }: { locale: Locale; live?: boolean }) {
  const m = authMessages[locale];
  const { busy, error, signOut } = useSignOut(live);
  return <div className="auth-fields">
    <button className="button button-line" type="button" disabled={busy} onClick={signOut}>
      <Icon name="logout" />{m.signOut}
    </button>
    {error && <p role="alert">{m.signOutError}</p>}
  </div>;
}

export function FamilySetup({ locale, email, context }: { locale: Locale; email: string; context: FamilyContext }) {
  const m = authMessages[locale];
  const f = familyMessages[locale];
  const keys = useRef(new Map<string, string>());
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [family, setFamily] = useState(context);
  const invited = family.pendingInvitations.length > 0;
  const current = family.membership !== null;

  async function choose(path: string) {
    if (active.current) return;
    active.current = true;
    const key = keys.current.get(path) ?? crypto.randomUUID();
    keys.current.set(path, key);
    setBusy(true);
    setError("");
    try {
      await mutate<FamilyContext>(path, {}, { key });
      window.location.replace("/family");
    } catch (failure) {
      if (recoverFamilyAccess(failure)) return;
      if (failure instanceof ClientApiError && failure.code === "FAMILY_ALREADY_JOINED") {
        window.location.replace("/family?notice=already-joined");
        return;
      }
      setChecking(true);
      const refreshed = await readApi<FamilyContext>("/api/family/context").catch(() => null);
      if (refreshed?.membership) {
        window.location.replace("/family");
        return;
      }
      if (refreshed) setFamily(refreshed);
      else if (failure instanceof ClientApiError && failure.current) setFamily(failure.current as FamilyContext);
      setError(failure instanceof ClientApiError && failure.code === "INVITATION_UNAVAILABLE" ? f.joinUnavailable : m.recovery);
    } finally {
      active.current = false;
      setBusy(false);
      setChecking(false);
    }
  }

  return (
    <main className="welcome-screen">
      <div className="welcome-card auth-card card">
        <LanguageSwitch locale={locale} />
        <Brand />
        <h1>{invited ? m.chooseFamily : m.setupFamily}</h1>
        <p>{email}</p>
        {invited && <section className="setup-invitations">
          <h2>{m.invitations}</h2>
          <ul>{family.pendingInvitations.map((invitation) => <li key={invitation.id}>
            <span>{invitation.familyLabel}</span>
            {!current && <button type="button" className="button button-line" disabled={busy}
              onClick={() => void choose("/api/family/invitations/" + invitation.id + "/accept")}>{f.join}</button>}
          </li>)}</ul>
        </section>}
        {current ? <>
          <p>{m.invitedWithFamily}</p>
          <Link className="button button-primary" href="/family">{m.continueFamily}</Link>
          <Link className="button button-line" href="/settings">{m.settings}</Link>
        </> : <button className="button button-primary" type="button" disabled={busy} onClick={() => void choose("/api/family")}>
          {busy ? m.checking : invited ? m.newFamily : m.setupFamily}
        </button>}
        {checking && <p role="status">{f.checkStatus}</p>}
        {error && <p role="alert">{error}</p>}
        <SignOutButton locale={locale} />
      </div>
    </main>
  );
}
