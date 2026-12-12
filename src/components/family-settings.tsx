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
  const { locale, m, learners } = usePreview();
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
  const inviteDialog = useRef<HTMLDialogElement>(null);
  const transferDialog = useRef<HTMLDialogElement>(null);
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
      inviteDialog.current?.close();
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
      transferDialog.current?.close();
      await refresh();
    });
  }

  const recipients = people.filter((person) => person.role === "MEMBER");
  const offerTarget = people.find((person) => person.membershipId === transfer?.toMembershipId);

  const title = learners[0] ? text.titleFor(learners[0].name) : text.title;

  function openDialog(dialog: HTMLDialogElement | null) {
    setError("");
    dialog?.showModal();
  }

  return <section className="card settings-card" aria-labelledby="family-management-title">
    <div className="settings-card-title"><h2 id="family-management-title">{title}</h2></div>
    {family.notifications.some(({ kind }) => kind === "AUTO_PROMOTED") && <p className="settings-note" role="status">{text.promoted}</p>}
    <ul className="settings-rows family-members" aria-label={text.members}>
      {people.map((person) => <li key={person.membershipId} className="family-member">
        <span className={`parent-avatar parent-avatar-${person.role === "ADMIN" ? "leaf" : "sky"}`} aria-hidden="true">
          {person.displayLabel.slice(0, 1).toLocaleUpperCase(locale)}
        </span>
        <span className="family-member-name">{person.displayLabel}
          {person.membershipId === member?.membershipId && <small> · {text.you}</small>}</span>
        <span className={person.role === "ADMIN" ? "pill tint-leaf" : "pill"} title={person.role === "ADMIN" ? text.admin : text.member}>
          {person.role}</span>
      </li>)}
    </ul>
    {!!family.pendingInvitations.length && <Link className="button button-line button-sm" href="/family/setup">{text.pendingInvites}</Link>}
    {transfer && transfer.toMembershipId === member?.membershipId && <div className="family-transfer-offer">
      <p>{text.transferReceived}</p>
      <button className="button button-primary" type="button" disabled={busy} onClick={() => void run(async () => {
        await command("/api/family/admin-transfer/" + transfer.id + "/accept", {});
        await refresh();
      })}>{text.acceptTransfer}</button>
    </div>}
    <div className="family-actions">
      {isAdmin && <button className="button button-line" type="button" disabled={busy}
        onClick={() => openDialog(inviteDialog.current)}>{text.inviteByEmail}</button>}
      {isAdmin && !!recipients.length && <button className="button button-line" type="button" disabled={busy}
        onClick={() => openDialog(transferDialog.current)}>{text.transfer}…</button>}
      <button className="button family-leave" type="button" disabled={busy} onClick={beginLeave}>{text.leave}…</button>
    </div>
    {isAdmin && offerTarget && <p className="settings-note" role="status">{text.transferWaiting} · {offerTarget.displayLabel}</p>}
    {isAdmin && !!invitations.length && <ul className="settings-rows" aria-label={text.pendingInvites}>
      {invitations.map((invitation) => <li key={invitation.invitationId} className="settings-row family-invitation">
        <div className="settings-row-copy">
          <strong>{invitation.email}</strong>
          <span>{text.expiry} {date.format(new Date(invitation.expiresAt))}</span>
          <span>{invitation.deliveryState === "QUEUED" ? text.queued : invitation.deliveryState === "SENT" ? text.sent : text.failed}</span>
        </div>
        <button type="button" className="button button-line button-sm" disabled={busy || Date.parse(invitation.resendAt) > now}
          onClick={() => manageInvitation(invitation.invitationId, "resend")}>{text.resend}</button>
        <button type="button" className="button button-sm family-leave" disabled={busy}
          onClick={() => manageInvitation(invitation.invitationId, "revoke")}>{text.revoke}</button>
      </li>)}
    </ul>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {isAdmin && <dialog className="modal settings-dialog" ref={inviteDialog} aria-labelledby="family-invite-title">
      <h2 id="family-invite-title">{text.invite}</h2>
      <form onSubmit={invite} noValidate>
        <div className="fields">
          <label className="field" htmlFor="invite-email">{text.inviteEmail}</label>
          <input className="input" id="invite-email" type="email" value={email} maxLength={254} required
            onChange={(event) => setEmail(event.currentTarget.value)} />
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="button button-line" type="button" disabled={busy} onClick={() => inviteDialog.current?.close()}>{m.cancel}</button>
          <button className="button button-primary" type="submit" disabled={busy}>{text.sendInvite}</button>
        </div>
      </form>
    </dialog>}
    {isAdmin && <dialog className="modal settings-dialog" ref={transferDialog} aria-labelledby="family-transfer-title">
      <h2 id="family-transfer-title">{text.transfer}</h2>
      <p>{text.transferEffect}</p>
      <form onSubmit={transferAdmin}>
        <div className="fields">
          <label className="field" htmlFor="transfer-target">{text.transferTo}</label>
          <select className="input" id="transfer-target" required value={target} onChange={(event) => setTarget(event.currentTarget.value)}>
            <option value="" disabled>{text.transferTo}</option>
            {recipients.map((person) => <option key={person.membershipId} value={person.membershipId}>{person.displayLabel}</option>)}
          </select>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button className="button button-line" type="button" disabled={busy} onClick={() => transferDialog.current?.close()}>{m.cancel}</button>
          <button className="button button-primary" type="submit" disabled={busy}>{text.sendTransferOffer}</button>
        </div>
      </form>
    </dialog>}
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
