"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ClientApiError, mutate, readApi, recoverFamilyAccess } from "@/lib/client-api";
import type { FamilyContext, Membership } from "@/lib/family";
import type { InvitationStatus } from "@/lib/family-invitations";
import type { DeparturePreview, FamilyPerson } from "@/lib/family-membership";
import { familyMessages } from "@/lib/family-messages";
import { usePreview } from "./preview-context";

type Roster = { member: Membership; people: FamilyPerson[] };

export function FamilySettings({ initial, initialPeople, initialInvitations, initialNow }: {
  initial: FamilyContext;
  initialPeople: FamilyPerson[];
  initialInvitations: InvitationStatus[];
  initialNow: number;
}) {
  const { locale, m } = usePreview();
  const text = familyMessages[locale];
  const [family, setFamily] = useState(initial);
  const [people, setPeople] = useState(initialPeople);
  const [invitations, setInvitations] = useState(initialInvitations);
  const [email, setEmail] = useState("");
  const [target, setTarget] = useState("");
  const [now, setNow] = useState(initialNow);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [departure, setDeparture] = useState<DeparturePreview | null>(null);
  const [departureError, setDepartureError] = useState("");
  const inFlight = useRef(false);
  const keys = useRef(new Map<string, string>());
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const member = family.membership;
  const isAdmin = member?.role === "ADMIN";
  const transfer = family.pendingAdminTransfer;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" });

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, []);

  async function refresh() {
    const latest = await readApi<FamilyContext>("/api/family/context");
    if (!latest.membership) {
      window.location.replace("/family/setup");
      return;
    }
    setFamily(latest);
    const roster = await readApi<Roster>("/api/family/people");
    setPeople(roster.people);
    setInvitations(roster.member.role === "ADMIN" ? await readApi<InvitationStatus[]>("/api/family/invitations") : []);
  }

  async function command<Result>(path: string, body: object) {
    const signature = path + JSON.stringify(body);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const result = await mutate<Result>(path, body, { key });
    keys.current.delete(signature);
    return result;
  }

  async function run(work: () => Promise<void>, onFailure?: (failure: unknown) => Promise<boolean>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (recoverFamilyAccess(failure)) return;
      if (failure instanceof ClientApiError && failure.code === "ADMIN_REQUIRED") {
        setError(text.roleChanged);
        window.location.reload();
      } else if (!onFailure || !await onFailure(failure)) {
        let message: string = text.unavailable;
        if (failure instanceof ClientApiError) {
          if (failure.fields?.email) message = text.inviteInvalid;
          else if (failure.code === "INVITATION_UNAVAILABLE") message = text.joinUnavailable;
          else if (failure.code === "TRANSFER_UNAVAILABLE") message = text.transferUnavailable;
          else if (failure.retryAt) message = text.waitToResend + " " + date.format(new Date(failure.retryAt));
        }
        setError(message);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await command("/api/family/invitations", { email: email.trim() });
      setEmail("");
      await refresh();
    });
  }

  function manageInvitation(invitationId: string, action: "revoke" | "resend") {
    if (action === "revoke" && !window.confirm(text.revokeQuestion)) return;
    void run(async () => {
      await command("/api/family/invitations/" + invitationId + "/" + action, {});
      await refresh();
    });
  }

  function beginLeave() {
    void run(async () => {
      setDeparture(await readApi<DeparturePreview>("/api/family/departure"));
      setDepartureError("");
      leaveDialog.current?.showModal();
    });
  }

  function confirmLeave() {
    if (!departure) return;
    setDepartureError("");
    void run(async () => {
      const result = await command<FamilyContext>("/api/family/departure", {
        membershipId: departure.membershipId,
        expectedSuccessorId: departure.expectedSuccessorId,
        expectedClosesFamily: departure.closesFamily,
      });
      window.location.replace(result.membership ? "/family" : "/family/setup");
    }, async (failure) => {
      if (failure instanceof ClientApiError && failure.code === "SUCCESSOR_CHANGED" && failure.current) {
        setDeparture(failure.current as DeparturePreview);
        setDepartureError(text.changedSuccessor);
        return true;
      }
      setChecking(true);
      const latest = await readApi<FamilyContext>("/api/family/context").catch(() => null);
      setChecking(false);
      if (latest && !latest.membership) window.location.replace("/family/setup");
      else if (latest?.membership?.membershipId !== undefined && latest.membership.membershipId !== departure.membershipId) {
        window.location.replace("/family");
      } else setDepartureError(text.unavailable);
      return true;
    });
  }

  function transferAdmin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;
    void run(async () => {
      await command("/api/family/admin-transfer", { targetMembershipId: target });
      setTarget("");
      await refresh();
    });
  }

  const recipients = people.filter((person) => person.role === "MEMBER");
  const offerTarget = people.find((person) => person.membershipId === transfer?.toMembershipId);

  return <section className="card empty-card family-settings" aria-labelledby="family-management-title">
    <h2 id="family-management-title">{text.title}</h2>
    {family.notifications.some(({ kind }) => kind === "AUTO_PROMOTED") && <p role="status">{text.promoted}</p>}
    <h3>{text.members}</h3>
    <ul className="family-management-list">
      {people.map((person) => <li key={person.membershipId}>
        <span>{person.displayLabel}{person.membershipId === member?.membershipId ? ` · ${text.you}` : ""}</span>
        <span className="pill tint-leaf">{person.role === "ADMIN" ? text.admin : text.member}</span>
      </li>)}
    </ul>
    {!!family.pendingInvitations.length && <Link className="button button-line" href="/family/setup">{text.pendingInvites}</Link>}
    {transfer && transfer.toMembershipId === member?.membershipId && <div className="auth-fields">
      <p>{text.transferReceived}</p>
      <button className="button button-primary" type="button" disabled={busy} onClick={() => void run(async () => {
        await command("/api/family/admin-transfer/" + transfer.id + "/accept", {});
        await refresh();
      })}>{text.acceptTransfer}</button>
    </div>}
    {isAdmin && <>
      <form className="auth-fields" onSubmit={invite} noValidate>
        <label htmlFor="invite-email">{text.inviteEmail}</label>
        <input className="input" id="invite-email" type="email" value={email} maxLength={254} required
          onChange={(event) => setEmail(event.currentTarget.value)} />
        <button className="button button-primary" type="submit" disabled={busy}>{text.invite}</button>
      </form>
      {!!invitations.length && <>
        <h3>{text.pendingInvites}</h3>
        <ul className="family-management-list">
          {invitations.map((invitation) => <li key={invitation.invitationId}>
            <div><strong>{invitation.email}</strong><br />
              <small>{text.expiry} {date.format(new Date(invitation.expiresAt))}</small><br />
              <small>{invitation.deliveryState === "QUEUED" ? text.queued : invitation.deliveryState === "SENT" ? text.sent : text.failed}</small>
            </div>
            <div className="auth-actions">
              <button type="button" className="button button-line" disabled={busy || Date.parse(invitation.resendAt) > now}
                onClick={() => manageInvitation(invitation.invitationId, "resend")}>{text.resend}</button>
              <button type="button" className="button button-line" disabled={busy}
                onClick={() => manageInvitation(invitation.invitationId, "revoke")}>{text.revoke}</button>
            </div>
          </li>)}
        </ul>
      </>}
      {!!recipients.length && <form className="auth-fields" onSubmit={transferAdmin}>
        <h3>{text.transfer}</h3>
        <p>{text.transferEffect}</p>
        {offerTarget && <p role="status">{text.transferWaiting} · {offerTarget.displayLabel}</p>}
        <label htmlFor="transfer-target">{text.transferTo}</label>
        <select className="input" id="transfer-target" required value={target} onChange={(event) => setTarget(event.currentTarget.value)}>
          <option value="" disabled>{text.transferTo}</option>
          {recipients.map((person) => <option key={person.membershipId} value={person.membershipId}>{person.displayLabel}</option>)}
        </select>
        <button className="button button-line" type="submit" disabled={busy}>{text.sendTransferOffer}</button>
      </form>}
    </>}
    {error && <p role="alert">{error}</p>}
    <button className="button button-line" type="button" disabled={busy} onClick={beginLeave}>{text.leave}…</button>
    <dialog className="modal family-settings-dialog" ref={leaveDialog} aria-labelledby="family-leave-title">
      <h2 id="family-leave-title">{text.leaveReview}</h2>
      <p>{text.leaveEffect}</p>
      {departure?.closesFamily && <p>{text.closesFamily}</p>}
      {departure?.expectedSuccessorDisplayName && <p>{text.newAdmin} · <strong>{departure.expectedSuccessorDisplayName}</strong></p>}
      {checking && <p role="status">{text.checkStatus}</p>}
      {departureError && <p role="alert">{departureError}</p>}
      <div className="modal-actions">
        <button className="button button-line" type="button" disabled={busy} onClick={() => leaveDialog.current?.close()}>{m.cancel}</button>
        <button className="button button-line" type="button" disabled={busy} onClick={confirmLeave}>{text.leave}</button>
      </div>
    </dialog>
  </section>;
}
