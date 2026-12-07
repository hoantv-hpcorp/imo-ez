BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."invitation_delivery_state" AS ENUM ('QUEUED', 'SENT', 'FAILED');

-- DropIndex
DROP INDEX "imo_private"."invitations_pending_email_key";

-- AlterTable
ALTER TABLE "imo_private"."accounts" ADD COLUMN     "display_label" TEXT;

-- AlterTable
ALTER TABLE "imo_private"."families" ADD COLUMN     "purge_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "imo_private"."invitations" ADD COLUMN     "delivery_revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "delivery_state" "imo_private"."invitation_delivery_state" NOT NULL DEFAULT 'QUEUED',
ADD COLUMN     "resend_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "superseded_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "imo_private"."admin_transfers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "from_membership_id" UUID NOT NULL,
    "to_membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),

    CONSTRAINT "admin_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."family_notices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."family_audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'committed',
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admin_transfers_family_id_idx" ON "imo_private"."admin_transfers"("family_id");

-- CreateIndex
CREATE INDEX "admin_transfers_from_membership_id_idx" ON "imo_private"."admin_transfers"("from_membership_id");

-- CreateIndex
CREATE INDEX "admin_transfers_to_membership_id_idx" ON "imo_private"."admin_transfers"("to_membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "admin_transfers_one_pending_key" ON "imo_private"."admin_transfers"("family_id") WHERE ("accepted_at" IS NULL AND "cancelled_at" IS NULL);

-- CreateIndex
CREATE INDEX "family_notices_account_id_created_at_idx" ON "imo_private"."family_notices"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "family_notices_family_id_idx" ON "imo_private"."family_notices"("family_id");

-- CreateIndex
CREATE INDEX "family_audit_events_occurred_at_idx" ON "imo_private"."family_audit_events"("occurred_at");

-- CreateIndex
CREATE INDEX "families_purge_at_idx" ON "imo_private"."families"("purge_at");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_pending_email_key" ON "imo_private"."invitations"("family_id", "email_key") WHERE ("accepted_at" IS NULL AND "revoked_at" IS NULL AND "superseded_at" IS NULL);

-- AddForeignKey
ALTER TABLE "imo_private"."admin_transfers" ADD CONSTRAINT "admin_transfers_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."admin_transfers" ADD CONSTRAINT "admin_transfers_from_membership_id_fkey" FOREIGN KEY ("from_membership_id") REFERENCES "imo_private"."memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."admin_transfers" ADD CONSTRAINT "admin_transfers_to_membership_id_fkey" FOREIGN KEY ("to_membership_id") REFERENCES "imo_private"."memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."family_notices" ADD CONSTRAINT "family_notices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."family_notices" ADD CONSTRAINT "family_notices_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE imo_private.families ADD CHECK (purge_at IS NULL OR (closed_at IS NOT NULL AND purge_at > closed_at));
ALTER TABLE imo_private.invitations ADD CHECK (delivery_revision > 0);
ALTER TABLE imo_private.admin_transfers ADD CHECK (from_membership_id <> to_membership_id);
ALTER TABLE imo_private.admin_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.family_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.family_audit_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON imo_private.invitations TO imo_app;
GRANT UPDATE (revoked_at, superseded_at, resend_at, delivery_revision, delivery_state)
    ON imo_private.invitations TO imo_app;
GRANT SELECT ON imo_private.family_notices TO imo_app;
GRANT INSERT ON imo_private.family_audit_events TO imo_app;

CREATE POLICY invitations_admin_read ON imo_private.invitations FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.memberships m JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = invitations.family_id AND m.role = 'ADMIN' AND f.closed_at IS NULL));
CREATE POLICY invitations_admin_create ON imo_private.invitations FOR INSERT TO imo_app
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.memberships m JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = invitations.family_id AND m.role = 'ADMIN' AND f.closed_at IS NULL));
CREATE POLICY invitations_admin_change ON imo_private.invitations FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.memberships m JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = invitations.family_id AND m.role = 'ADMIN' AND f.closed_at IS NULL))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.memberships m JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = invitations.family_id AND m.role = 'ADMIN' AND f.closed_at IS NULL));
CREATE POLICY family_notices_recipient_read ON imo_private.family_notices FOR SELECT TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = family_notices.family_id));
CREATE POLICY family_audit_actor_write ON imo_private.family_audit_events FOR INSERT TO imo_app
    WITH CHECK (actor_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));

CREATE OR REPLACE FUNCTION imo_private.lock_current_account()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    verified_email text := nullif(pg_catalog.current_setting('imo.verified_email', true), '');
BEGIN
    IF actor IS NULL OR verified_email IS NULL THEN
        RAISE EXCEPTION 'Verified account context required' USING ERRCODE = '42501';
    END IF;
    INSERT INTO imo_private.accounts AS a (id, display_label) VALUES (actor, verified_email)
    ON CONFLICT (id) DO UPDATE SET display_label = excluded.display_label
        WHERE a.display_label IS DISTINCT FROM excluded.display_label;
    PERFORM 1 FROM imo_private.accounts WHERE id = actor FOR UPDATE;
END
$$;

CREATE OR REPLACE FUNCTION imo_private.pending_family_invitations()
RETURNS TABLE (id uuid, family_label text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT i.id, i.family_label, i.expires_at
    FROM imo_private.invitations i
    JOIN imo_private.families f ON f.id = i.family_id AND f.closed_at IS NULL
    WHERE nullif(pg_catalog.current_setting('imo.account_id', true), '') IS NOT NULL
      AND i.email_key = nullif(pg_catalog.current_setting('imo.verified_email', true), '')
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.superseded_at IS NULL AND i.expires_at > now()
    ORDER BY i.expires_at, i.id
$$;

CREATE OR REPLACE FUNCTION imo_private.establish_family(explicit_request boolean)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    new_family uuid;
BEGIN
    PERFORM imo_private.lock_current_account();
    IF EXISTS (SELECT 1 FROM imo_private.memberships WHERE account_id = actor AND ended_at IS NULL)
        OR (NOT explicit_request AND EXISTS (SELECT 1 FROM imo_private.pending_family_invitations())) THEN
        RETURN NULL;
    END IF;
    INSERT INTO imo_private.families DEFAULT VALUES RETURNING id INTO new_family;
    INSERT INTO imo_private.memberships (account_id, family_id, role) VALUES (actor, new_family, 'ADMIN');
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, new_family, 'CREATE_FAMILY');
    RETURN new_family;
END
$$;

CREATE FUNCTION imo_private.family_people()
RETURNS TABLE (membership_id uuid, display_label text, role imo_private.family_role, started_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT m.id, coalesce(a.display_label, left(m.id::text, 8)), m.role, m.started_at
    FROM imo_private.memberships own
    JOIN imo_private.families f ON f.id = own.family_id AND f.closed_at IS NULL
    JOIN imo_private.memberships m ON m.family_id = f.id AND m.ended_at IS NULL
    JOIN imo_private.accounts a ON a.id = m.account_id
    WHERE own.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
      AND own.ended_at IS NULL
    ORDER BY m.started_at, m.id
$$;

CREATE FUNCTION imo_private.pending_admin_transfer()
RETURNS TABLE (id uuid, from_membership_id uuid, to_membership_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT t.id, t.from_membership_id, t.to_membership_id
    FROM imo_private.admin_transfers t
    JOIN imo_private.families f ON f.id = t.family_id AND f.closed_at IS NULL
    JOIN imo_private.memberships m ON m.family_id = t.family_id AND m.id IN (t.from_membership_id, t.to_membership_id)
    WHERE m.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
      AND m.ended_at IS NULL AND t.accepted_at IS NULL AND t.cancelled_at IS NULL
$$;

CREATE FUNCTION imo_private.join_family_invitation(invitation_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    verified_email text := nullif(pg_catalog.current_setting('imo.verified_email', true), '');
    target_family uuid;
BEGIN
    PERFORM imo_private.lock_current_account();
    IF EXISTS (SELECT 1 FROM imo_private.memberships m WHERE m.account_id = actor AND m.ended_at IS NULL) THEN
        RETURN NULL;
    END IF;
    SELECT f.id INTO target_family FROM imo_private.invitations i
    JOIN imo_private.families f ON f.id = i.family_id AND f.closed_at IS NULL
    WHERE i.id = invitation_id AND i.email_key = verified_email
    FOR UPDATE OF f;
    IF target_family IS NULL THEN RETURN NULL; END IF;
    UPDATE imo_private.invitations i SET accepted_at = clock_timestamp()
    WHERE i.id = invitation_id AND i.family_id = target_family AND i.email_key = verified_email
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.superseded_at IS NULL AND i.expires_at > clock_timestamp();
    IF NOT FOUND THEN RETURN NULL; END IF;
    INSERT INTO imo_private.memberships (account_id, family_id, role) VALUES (actor, target_family, 'MEMBER');
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, invitation_id, 'ACCEPT_INVITATION');
    RETURN target_family;
END
$$;

CREATE FUNCTION imo_private.family_departure_state()
RETURNS TABLE (membership_id uuid, family_id uuid, successor_id uuid, successor_label text, closes_family boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT own.id, own.family_id,
        CASE WHEN own.role = 'ADMIN' THEN next_member.membership_id END,
        CASE WHEN own.role = 'ADMIN' THEN next_member.display_label END,
        next_member.membership_id IS NULL
    FROM imo_private.memberships own
    JOIN imo_private.families f ON f.id = own.family_id AND f.closed_at IS NULL
    LEFT JOIN LATERAL (
        SELECT m.membership_id, m.display_label FROM imo_private.family_people() m
        WHERE m.membership_id <> own.id ORDER BY m.started_at, m.membership_id LIMIT 1
    ) next_member ON true
    WHERE own.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
      AND own.ended_at IS NULL
$$;

CREATE FUNCTION imo_private.depart_family(expected_membership uuid, expected_successor uuid, receipt_key text, receipt_hash text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    target_family uuid;
    preview record;
    previous imo_private.family_action_receipts%ROWTYPE;
    departed_at timestamptz;
    successor_account uuid;
BEGIN
    PERFORM imo_private.lock_current_account();
    SELECT * INTO previous FROM imo_private.family_action_receipts r
        WHERE r.account_id = actor AND r.action = 'DEPART_FAMILY' AND r.key = receipt_key;
    IF FOUND THEN
        IF previous.fingerprint <> receipt_hash THEN RETURN 'IDEMPOTENCY_CONFLICT'; END IF;
        RETURN 'DEPARTED';
    END IF;
    target_family := imo_private.lock_current_family();
    IF target_family IS NULL THEN RETURN 'FAMILY_REQUIRED'; END IF;
    SELECT * INTO preview FROM imo_private.family_departure_state();
    IF preview.membership_id IS DISTINCT FROM expected_membership THEN RETURN 'MEMBERSHIP_CHANGED'; END IF;
    IF preview.successor_id IS DISTINCT FROM expected_successor THEN RETURN 'SUCCESSOR_CHANGED'; END IF;

    departed_at := clock_timestamp();
    UPDATE imo_private.memberships SET ended_at = departed_at WHERE id = expected_membership;
    UPDATE imo_private.admin_transfers SET cancelled_at = departed_at
        WHERE family_id = target_family AND accepted_at IS NULL AND cancelled_at IS NULL
          AND expected_membership IN (from_membership_id, to_membership_id);

    IF preview.closes_family THEN
        UPDATE imo_private.families SET closed_at = departed_at, purge_at = departed_at + interval '30 days'
            WHERE id = target_family;
        UPDATE imo_private.invitations SET revoked_at = departed_at
            WHERE family_id = target_family AND accepted_at IS NULL AND revoked_at IS NULL AND superseded_at IS NULL;
        INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, target_family, 'CLOSE_FAMILY');
    ELSIF preview.successor_id IS NOT NULL THEN
        UPDATE imo_private.memberships SET role = 'ADMIN' WHERE id = preview.successor_id AND family_id = target_family
            RETURNING account_id INTO successor_account;
        INSERT INTO imo_private.family_notices (account_id, family_id, kind)
            VALUES (successor_account, target_family, 'AUTO_PROMOTED');
        INSERT INTO imo_private.family_audit_events (actor_id, target_id, action)
            VALUES (actor, preview.successor_id, 'PROMOTE_SUCCESSOR');
    END IF;
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, expected_membership, 'DEPART_FAMILY');
    INSERT INTO imo_private.family_action_receipts (account_id, family_id, action, key, fingerprint, result)
        VALUES (actor, target_family, 'DEPART_FAMILY', receipt_key, receipt_hash, '{"departed":true}');
    RETURN 'DEPARTED';
END
$$;

CREATE FUNCTION imo_private.offer_admin_transfer(target_membership uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    target_family uuid := imo_private.lock_current_family();
    admin_membership uuid;
    transfer uuid;
BEGIN
    SELECT m.id INTO admin_membership FROM imo_private.memberships m
        WHERE m.family_id = target_family AND m.account_id = actor AND m.ended_at IS NULL AND m.role = 'ADMIN';
    IF admin_membership IS NULL OR NOT EXISTS (SELECT 1 FROM imo_private.memberships m
        WHERE m.id = target_membership AND m.family_id = target_family AND m.ended_at IS NULL AND m.role = 'MEMBER')
        THEN RETURN NULL; END IF;
    SELECT t.id INTO transfer FROM imo_private.admin_transfers t WHERE t.family_id = target_family
        AND t.to_membership_id = target_membership AND t.accepted_at IS NULL AND t.cancelled_at IS NULL;
    IF transfer IS NOT NULL THEN RETURN transfer; END IF;
    UPDATE imo_private.admin_transfers SET cancelled_at = clock_timestamp()
        WHERE family_id = target_family AND accepted_at IS NULL AND cancelled_at IS NULL;
    INSERT INTO imo_private.admin_transfers (family_id, from_membership_id, to_membership_id)
        VALUES (target_family, admin_membership, target_membership) RETURNING id INTO transfer;
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, transfer, 'OFFER_ADMIN_TRANSFER');
    RETURN transfer;
END
$$;

CREATE FUNCTION imo_private.accept_admin_transfer(transfer_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    target_family uuid := imo_private.lock_current_family();
    transfer imo_private.admin_transfers%ROWTYPE;
BEGIN
    SELECT t.* INTO transfer FROM imo_private.admin_transfers t
    JOIN imo_private.memberships successor ON successor.id = t.to_membership_id AND successor.family_id = t.family_id
    JOIN imo_private.memberships outgoing ON outgoing.id = t.from_membership_id AND outgoing.family_id = t.family_id
    WHERE t.id = transfer_id AND t.family_id = target_family AND t.accepted_at IS NULL AND t.cancelled_at IS NULL
      AND successor.account_id = actor AND successor.ended_at IS NULL AND successor.role = 'MEMBER'
      AND outgoing.ended_at IS NULL AND outgoing.role = 'ADMIN';
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE imo_private.memberships SET role = 'MEMBER' WHERE id = transfer.from_membership_id;
    UPDATE imo_private.memberships SET role = 'ADMIN' WHERE id = transfer.to_membership_id;
    UPDATE imo_private.admin_transfers SET accepted_at = clock_timestamp() WHERE id = transfer_id;
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action) VALUES (actor, transfer_id, 'ACCEPT_ADMIN_TRANSFER');
    RETURN true;
END
$$;

REVOKE ALL ON FUNCTION imo_private.family_people(), imo_private.pending_admin_transfer(), imo_private.join_family_invitation(uuid),
    imo_private.family_departure_state(), imo_private.depart_family(uuid, uuid, text, text),
    imo_private.offer_admin_transfer(uuid), imo_private.accept_admin_transfer(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.family_people(), imo_private.pending_admin_transfer(), imo_private.join_family_invitation(uuid),
    imo_private.family_departure_state(), imo_private.depart_family(uuid, uuid, text, text),
    imo_private.offer_admin_transfer(uuid), imo_private.accept_admin_transfer(uuid) TO imo_app;

COMMIT;
