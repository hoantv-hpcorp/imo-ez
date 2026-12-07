BEGIN;

-- CreateTable
CREATE TABLE "imo_private"."learners" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "nickname" TEXT NOT NULL,
    "nickname_key" TEXT NOT NULL,
    "grade" SMALLINT NOT NULL,
    "avatar_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."invitations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "family_label" TEXT NOT NULL,
    "email_key" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "accepted_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."family_action_receipts" (
    "account_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_action_receipts_pkey" PRIMARY KEY ("account_id","action","key")
);

-- CreateIndex
CREATE UNIQUE INDEX "learners_family_id_nickname_key_key" ON "imo_private"."learners"("family_id", "nickname_key");

-- CreateIndex
CREATE INDEX "invitations_email_key_expires_at_idx" ON "imo_private"."invitations"("email_key", "expires_at");

-- CreateIndex
CREATE INDEX "invitations_family_id_idx" ON "imo_private"."invitations"("family_id");

-- CreateIndex
CREATE INDEX "family_action_receipts_family_id_idx" ON "imo_private"."family_action_receipts"("family_id");

-- AddForeignKey
ALTER TABLE "imo_private"."learners" ADD CONSTRAINT "learners_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."invitations" ADD CONSTRAINT "invitations_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."family_action_receipts" ADD CONSTRAINT "family_action_receipts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."family_action_receipts" ADD CONSTRAINT "family_action_receipts_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE imo_private.learners ADD CONSTRAINT learners_valid_profile
    CHECK (grade BETWEEN 1 AND 5 AND nickname = btrim(nickname)
        AND char_length(nickname) BETWEEN 1 AND 256 AND char_length(nickname_key) BETWEEN 1 AND 256);
ALTER TABLE imo_private.invitations ADD CONSTRAINT invitations_email_normalized CHECK (email_key = lower(btrim(email_key)));
CREATE UNIQUE INDEX invitations_pending_email_key ON imo_private.invitations (family_id, email_key)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE imo_private.learners ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.family_action_receipts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON imo_private.learners TO imo_app;
GRANT UPDATE (nickname, nickname_key, grade, avatar_id) ON imo_private.learners TO imo_app;
GRANT SELECT, INSERT ON imo_private.family_action_receipts TO imo_app;

CREATE POLICY learner_family_read ON imo_private.learners FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learners.family_id));
CREATE POLICY learner_family_create ON imo_private.learners FOR INSERT TO imo_app
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learners.family_id));
CREATE POLICY learner_family_edit ON imo_private.learners FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learners.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learners.family_id));
CREATE POLICY family_action_self_read ON imo_private.family_action_receipts FOR SELECT TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));
CREATE POLICY family_action_self_create ON imo_private.family_action_receipts FOR INSERT TO imo_app
    WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = family_action_receipts.family_id));

-- These entry points are restricted to the server's runtime connection. The server
-- sets identity and verified email from Supabase Auth inside each transaction.
CREATE FUNCTION imo_private.pending_family_invitations()
RETURNS TABLE (id uuid, family_label text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT i.id, i.family_label, i.expires_at
    FROM imo_private.invitations i
    JOIN imo_private.families f ON f.id = i.family_id AND f.closed_at IS NULL
    WHERE nullif(pg_catalog.current_setting('imo.account_id', true), '') IS NOT NULL
      AND i.email_key = nullif(pg_catalog.current_setting('imo.verified_email', true), '')
      AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    ORDER BY i.expires_at, i.id
$$;

CREATE FUNCTION imo_private.lock_current_account()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
BEGIN
    IF actor IS NULL OR nullif(pg_catalog.current_setting('imo.verified_email', true), '') IS NULL THEN
        RAISE EXCEPTION 'Verified account context required' USING ERRCODE = '42501';
    END IF;
    INSERT INTO imo_private.accounts (id) VALUES (actor) ON CONFLICT (id) DO NOTHING;
    PERFORM 1 FROM imo_private.accounts WHERE id = actor FOR UPDATE;
END
$$;

CREATE FUNCTION imo_private.establish_family(explicit_request boolean)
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
    RETURN new_family;
END
$$;

CREATE FUNCTION imo_private.lock_current_family()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    target uuid;
BEGIN
    SELECT m.family_id INTO target
    FROM imo_private.memberships m
    JOIN imo_private.families f ON f.id = m.family_id AND f.closed_at IS NULL
    WHERE m.account_id = actor AND m.ended_at IS NULL
    FOR UPDATE OF f;
    IF NOT EXISTS (SELECT 1 FROM imo_private.memberships
        WHERE account_id = actor AND family_id = target AND ended_at IS NULL) THEN
        RETURN NULL;
    END IF;
    RETURN target;
END
$$;

REVOKE ALL ON FUNCTION imo_private.pending_family_invitations(), imo_private.lock_current_account(),
    imo_private.establish_family(boolean), imo_private.lock_current_family() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.pending_family_invitations(), imo_private.lock_current_account(),
    imo_private.establish_family(boolean), imo_private.lock_current_family() TO imo_app;

COMMIT;
