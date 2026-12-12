"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { authMessages } from "@/lib/auth-messages";
import { ClientApiError, mutate } from "@/lib/client-api";
import type { FamilyContext } from "@/lib/family";
import type { Locale } from "@/lib/messages";
import { privacyMessages } from "@/lib/privacy-messages";
import { Brand, LanguageSwitch } from "./branding";
import { Icon } from "./icons";

type Notice = "google-cancelled" | "temporary" | undefined;
type CodeRequest = { email: string; resendAt: string };
type LoginError = "invalidEmail" | "invalidCode" | "temporary";
const emptyCode = ["", "", "", "", "", ""];

function secondsUntil(deadline: number) {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}

export function LoginForm({ locale, notice }: {
  locale: Locale;
  notice?: Notice;
}) {
  const m = authMessages[locale];
  const [email, setEmail] = useState("");
  const [destination, setDestination] = useState("");
  const [digits, setDigits] = useState(emptyCode);
  const [error, setError] = useState<LoginError>();
  const [resent, setResent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [banner, setBanner] = useState(notice);
  const pending = useRef(false);
  const returnToEmail = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInputs = useRef<(HTMLInputElement | null)[]>([]);
  const code = digits.join("");

  useEffect(() => {
    if (!deadline) return;
    const interval = window.setInterval(() => {
      const seconds = secondsUntil(deadline);
      setRemaining(seconds);
      if (!seconds) window.clearInterval(interval);
    }, 250);
    return () => window.clearInterval(interval);
  }, [deadline]);

  useEffect(() => {
    if (destination) codeInputs.current[0]?.focus();
    else if (returnToEmail.current) {
      emailInput.current?.focus();
      returnToEmail.current = false;
    }
  }, [destination]);

  function updateDeadline(value: string) {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return;
    setDeadline(time);
    setRemaining(secondsUntil(time));
  }

  async function submit(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    setBanner(undefined);
    setResent(false);
    try {
      await work();
    } catch (failure) {
      if (failure instanceof ClientApiError && failure.retryAt) updateDeadline(failure.retryAt);
      if (failure instanceof ClientApiError && failure.fields?.email) setError("invalidEmail");
      else if (failure instanceof ClientApiError && failure.code === "INVALID_CODE") {
        setError("invalidCode");
        setDigits(emptyCode);
        codeInputs.current[0]?.focus();
      } else setError("temporary");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function requestCode(address: string, resend = false) {
    void submit(async () => {
      const sent = await mutate<CodeRequest>("/api/auth/email-code", { email: address });
      setDestination(sent.email);
      updateDeadline(sent.resendAt);
      setDigits(emptyCode);
      if (resend) {
        setResent(true);
        codeInputs.current[0]?.focus();
      }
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

  function updateCode(index: number, value: string) {
    if (pending.current) return;
    const entered = value.replace(/\D/g, "").slice(0, emptyCode.length);
    const start = entered.length === emptyCode.length ? 0 : index;
    const next = digits.slice();
    if (entered) {
      for (let offset = 0; offset < entered.length && start + offset < next.length; offset++) {
        next[start + offset] = entered[offset];
      }
      codeInputs.current[Math.min(start + entered.length, next.length - 1)]?.focus();
    } else next[index] = "";

    setError(undefined);
    setResent(false);
    setDigits(next);
    verify(next.join(""));
  }

  function editEmail() {
    returnToEmail.current = true;
    setDestination("");
    setDigits(emptyCode);
    setError(undefined);
    setResent(false);
  }

  function formSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (destination) verify(code);
    else requestCode(email);
  }

  return (
    <main className="login-screen" lang={locale}>
      <div className="login-hero">
        <span className="login-hero-dot" aria-hidden="true" />
        <Brand />
        <p className="login-hero-title">{m.heroTitle}</p>
        <p className="login-hero-intro">{m.heroIntro}</p>
        <ul className="login-benefits">
          <li><span><Icon name="users" /></span>{m.heroFamily}</li>
          <li><span><Icon name="chart" /></span>{m.heroProgress}</li>
          <li><span><Icon name="lock" /></span>{m.heroPasswordless}</li>
        </ul>
      </div>
      <LanguageSwitch locale={locale} />
      <section className="login-pane" aria-labelledby="login-title">
        <div className="login-content">
          {destination ? <>
            <button className="login-back" type="button" disabled={busy} onClick={editEmail}>
              <Icon name="left" />{m.back}
            </button>
            <div className="login-mail"><Icon name="mail" /></div>
            <h1 id="login-title">{m.checkInbox}</h1>
            <p className="login-lead" id="login-destination">
              {m.codeSent}{" "}
              <span className="login-address">
                <strong>{destination}</strong>{" "}
                <button className="login-text-button" type="button" disabled={busy}
                  aria-label={m.editEmailLabel} onClick={editEmail}>{m.editEmail}</button>
              </span>
            </p>
          </> : <>
            <h1 id="login-title">{m.welcome}</h1>
            <p className="login-lead">{m.intro}</p>
            {banner && <p className={`login-notice${banner === "temporary" ? " login-notice-error" : ""}`} role="status">
              {banner === "google-cancelled" ? m.googleCancelled : m.temporary}
            </p>}
            <button className="button button-line login-button login-google" type="button" disabled={busy}
              onClick={() => void submit(async () => {
                const { url } = await mutate<{ url: string }>("/api/auth/google", {});
                window.location.assign(url);
              })}>
              <GoogleMark />{m.google}
            </button>
            <div className="login-divider">{m.orEmail}</div>
          </>}

          <form onSubmit={formSubmit} noValidate>
            {destination ? (
              <div className="login-code" role="group" aria-label={m.enterCode} aria-describedby="login-destination login-code-help">
                {digits.map((digit, index) => (
                  <input key={index} ref={(input) => { codeInputs.current[index] = input; }} value={digit}
                    inputMode="numeric" autoComplete={index === 0 ? "one-time-code" : "off"}
                    aria-label={`${m.codeDigit} ${index + 1}`} aria-invalid={error === "invalidCode"}
                    aria-describedby={error ? "login-message" : undefined} readOnly={busy}
                    onChange={(event) => updateCode(index, event.currentTarget.value)}
                    onFocus={(event) => event.currentTarget.select()}
                    onPaste={(event) => {
                      event.preventDefault();
                      const pasted = event.clipboardData.getData("text");
                      if (/\d/.test(pasted)) updateCode(index, pasted);
                    }}
                    onKeyDown={(event) => {
                      if (busy) return;
                      if (event.key === "Backspace" && !digit && index > 0) {
                        event.preventDefault();
                        updateCode(index - 1, "");
                        codeInputs.current[index - 1]?.focus();
                      }
                      if (event.key === "ArrowLeft" && index > 0) codeInputs.current[index - 1]?.focus();
                      if (event.key === "ArrowRight" && index < digits.length - 1) codeInputs.current[index + 1]?.focus();
                    }} />
                ))}
              </div>
            ) : (
              <div className="login-field">
                <label htmlFor="auth-email">Email</label>
                <input className="input" id="auth-email" ref={emailInput} type="email" required inputMode="email"
                  placeholder="bome@example.com" autoComplete="email" aria-invalid={error === "invalidEmail"}
                  aria-describedby={error ? "login-message" : undefined} value={email}
                  onChange={(event) => { setEmail(event.currentTarget.value); setError(undefined); }} />
              </div>
            )}
            <div className="login-feedback">
              {error && <p className="login-error" id="login-message" role="alert">{m[error]}</p>}
              {resent && <p className="login-resent" role="status"><Icon name="mail" />{m.resent}</p>}
            </div>
            <button className="button button-primary login-button" type="submit" disabled={busy || !!destination && code.length !== 6}>
              {!destination && <Icon name="mail" />}
              {busy ? m.checking : destination ? m.login : m.send}
            </button>
          </form>

          {destination ? <>
            <div className="login-resend">
              {remaining > 0 && <span>{m.resendAfter} <b>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</b></span>}
              <button className="login-text-button" type="button" disabled={busy || remaining > 0}
                onClick={() => requestCode(destination, true)}>{m.resend}</button>
            </div>
            <p className="login-code-help" id="login-code-help">{m.codeHelp}</p>
          </> : <p className="login-first-sign-in">{m.firstSignIn}</p>}
          <p className="login-privacy"><Link href="/privacy">{privacyMessages[locale].link}</Link></p>
        </div>
      </section>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg className="login-google-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
