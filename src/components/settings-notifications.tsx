"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import { settingsMessages } from "@/lib/settings-messages";
import type { DeliveryStatus, NotificationSettingsView } from "@/lib/settings-types";
import { usePreview } from "./preview-context";

const path = "/api/settings/notifications";
type Preference = "weeklyEmail" | "submissionEmail";

/** This account's weekly summary and submission emails, with the latest delivery of each (FR-35). */
export function SettingsNotifications() {
  const { locale } = usePreview();
  const text = settingsMessages[locale];
  const [settings, setSettings] = useState<NotificationSettingsView | null>(null);
  const [status, setStatus] = useState<"loadFailed" | "saveFailed" | "saved" | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  const load = useCallback(() => readApi<NotificationSettingsView>(path).then(setSettings, (failure) => {
    if (!recoverFamilyAccess(failure)) setStatus("loadFailed");
  }), []);

  useEffect(() => { void load(); }, [load]);

  async function toggle(name: Preference) {
    if (inFlight.current || !settings) return;
    inFlight.current = true;
    setSaving(true);
    setStatus(null);
    try {
      setSettings(await mutate<NotificationSettingsView>(path, { [name]: !settings[name] }, { method: "PATCH" }));
      setStatus("saved");
    } catch (failure) {
      if (!recoverFamilyAccess(failure)) setStatus("saveFailed");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

  function row(name: Preference, label: string, help: string, delivery: DeliveryStatus | null) {
    return (
      <div className="settings-row">
        <div className="settings-row-copy">
          <strong id={`${name}-label`}>{label}</strong>
          <span id={`${name}-help`}>{help}</span>
          {delivery && <span className={delivery.state === "FAILED" ? "field-error" : "settings-pending"}>
            {text.delivery[delivery.state](time.format(new Date(delivery.at)))}
          </span>}
        </div>
        <button type="button" role="switch" className="settings-switch" aria-checked={settings?.[name] ?? false}
          aria-labelledby={`${name}-label`} aria-describedby={`${name}-help`} disabled={saving}
          onClick={() => void toggle(name)} />
      </div>
    );
  }

  return (
    <section className="card settings-card" aria-labelledby="settings-email-title">
      <div className="settings-card-title">
        <h2 id="settings-email-title">{text.emailTitle}</h2>
        <span className="new-tag">{text.newTag}</span>
      </div>
      {!settings
        ? status === "loadFailed"
          ? <div className="settings-message" role="alert">
              <p>{text.loadFailed}</p>
              <button type="button" className="button button-line button-sm" onClick={() => { setStatus(null); void load(); }}>{text.retry}</button>
            </div>
          : <p className="settings-message" role="status">{text.loading}</p>
        : <div className="settings-rows">
            {row("weeklyEmail", text.weeklyEmail, text.weeklyEmailHelp, settings.deliveries.weekly)}
            {row("submissionEmail", text.submissionEmail, text.submissionEmailHelp, settings.deliveries.submission)}
            <p className={status === "saveFailed" ? "field-error" : "settings-note"} role="status">
              {status === "saveFailed" ? text.saveFailed : status === "saved" ? text.saved : ""}
            </p>
          </div>}
    </section>
  );
}
