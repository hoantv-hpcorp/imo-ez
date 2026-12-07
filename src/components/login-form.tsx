"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { authMessages } from "@/lib/auth-messages";
import { ClientApiError, mutate } from "@/lib/client-api";
import type { FamilyContext } from "@/lib/family";
import type { Locale } from "@/lib/messages";
import { Brand, LanguageSwitch } from "./branding";

type Notice = "google-cancelled" | "temporary" | undefined;
type CodeRequest = { email: string; resendAt: string };

export function LoginForm({ locale, notice }: { locale: Locale; notice?: Notice }) {
  const m = authMessages[locale];
  const [email, setEmail] = useState("");
  const [destination, setDestination] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [banner, setBanner] = useState(notice === "google-cancelled" ? m.googleCancelled : notice === "temporary" ? m.temporary : "");
  const pending = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))), 250);
    return () => window.clearInterval(interval);
  }, [deadline]);

  useEffect(() => { if (destination) codeInput.current?.focus(); }, [destination]);

  function updateDeadline(value: string) {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return;
    setDeadline(time);
    setRemaining(Math.max(0, Math.ceil((time - Date.now()) / 1000)));
  }

  async function submit(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setBanner("");
    try {
      await work();
    } catch (failure) {
      if (failure instanceof ClientApiError && failure.retryAt) updateDeadline(failure.retryAt);
      if (failure instanceof ClientApiError && failure.fields?.email) setError(m.invalidEmail);
      else if (failure instanceof ClientApiError && failure.code === "INVALID_CODE") setError(m.invalidCode);
      else setError(m.temporary);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function requestCode(address: string) {
    void submit(async () => {
      const sent = await mutate<CodeRequest>("/api/auth/email-code", { email: address });
      setDestination(sent.email);
      updateDeadline(sent.resendAt);
      setCode("");
    });
  }

  function verify(token: string) {
    if (!/^\d{6}$/.test(token)) return;
    void submit(async () => {
      const pathFor = ({ screen }: FamilyContext) => screen === "FAMILY" ? "/family" : "/family/setup";
      try {
        const result = await mutate<FamilyContext>("/api/auth/email-code/verify", { email: destination, code: token });
        window.location.assign(pathFor(result));
      } catch (failure) {
        // A timeout can happen after verification committed its session cookie.
        if (!(failure instanceof ClientApiError) || failure.code === "TEMPORARY_UNAVAILABLE") {
          const reply = await fetch("/api/family/context", { cache: "no-store" }).catch(() => null);
          if (reply?.ok) {
            window.location.assign(pathFor(await reply.json()));
            return;
          }
        }
        throw failure;
      }
    });
  }

  function formSubmit(event: FormEvent) {
    event.preventDefault();
    if (destination) verify(code);
    else requestCode(email);
  }

  return (
    <main className="welcome-screen">
      <div className="welcome-card auth-card card">
        <LanguageSwitch locale={locale} />
        <Brand />
        <h1>{destination ? m.enterCode : m.login}</h1>
        {banner && <p role="status">{banner}</p>}
        {!destination && <><p>{m.intro}</p>
          <button className="button button-line" type="button" disabled={busy} onClick={() => void submit(async () => {
            const { url } = await mutate<{ url: string }>("/api/auth/google", {});
            window.location.assign(url);
          })}>{m.google}</button>
        </>}
        {destination && <p>{m.codeSent} <strong>{destination}</strong>.</p>}
        <form className="auth-fields" onSubmit={formSubmit} noValidate>
          {destination ? <>
            <label htmlFor="otp">{m.enterCode}</label>
            <input className="input auth-code" id="otp" ref={codeInput} value={code} inputMode="numeric"
              autoComplete="one-time-code" aria-describedby={error ? "login-error" : undefined}
              onChange={(event) => {
                const digits = event.currentTarget.value.replace(/\D/g, "").slice(0, 6);
                setError("");
                setCode(digits);
                if (digits.length === 6) verify(digits);
              }} />
          </> : <>
            <label htmlFor="auth-email">Email</label>
            <input className="input" id="auth-email" type="email" required autoComplete="email"
              aria-describedby={error ? "login-error" : undefined} value={email}
              onChange={(event) => { setEmail(event.target.value); setError(""); }} />
          </>}
          {error && <p id="login-error" role="alert">{error}</p>}
          <button className="button button-primary" type="submit" disabled={busy || !!destination && code.length !== 6}>
            {busy ? m.checking : destination ? m.verify : m.send}
          </button>
        </form>
        {destination && <div className="auth-actions">
          <button className="button button-line" type="button" disabled={busy}
            onClick={() => { setDestination(""); setCode(""); setError(""); }}>{m.editEmail}</button>
          <button className="button button-line" type="button" disabled={busy || remaining > 0}
            onClick={() => requestCode(destination)}>{m.resend}{remaining > 0 ? " (" + remaining + "s)" : ""}</button>
        </div>}
      </div>
    </main>
  );
}
