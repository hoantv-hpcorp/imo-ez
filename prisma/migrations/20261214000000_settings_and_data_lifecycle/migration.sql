BEGIN;

-- L4 learner settings, profile and history deletion, family purge and restore replay.

-- AlterTable
ALTER TABLE "imo_private"."learners" ADD COLUMN     "history_revision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "imo_private"."goal_settings" (
    "learner_id" UUID NOT NULL,
    "effective_date" DATE NOT NULL,
    "family_id" UUID NOT NULL,
    "daily_goal" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goal_settings_pkey" PRIMARY KEY ("learner_id","effective_date")
);

-- CreateTable: references to deleted data. IDs and times only, with no foreign keys, so a record
-- outlives the rows it describes and can be replayed against a restored backup.
CREATE TABLE "imo_private"."deletion_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "learner_id" UUID,
    "history_revision" INTEGER,
    "deleted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "exported_at" TIMESTAMPTZ(6),

    CONSTRAINT "deletion_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "goal_settings_family_id_idx" ON "imo_private"."goal_settings"("family_id");
CREATE INDEX "goal_settings_learner_id_family_id_idx" ON "imo_private"."goal_settings"("learner_id", "family_id");
CREATE INDEX "deletion_records_family_id_idx" ON "imo_private"."deletion_records"("family_id");
CREATE INDEX "deletion_records_learner_id_deleted_at_idx" ON "imo_private"."deletion_records"("learner_id", "deleted_at");
CREATE INDEX "deletion_records_unexported_idx" ON "imo_private"."deletion_records"("deleted_at") WHERE ("exported_at" IS NULL);

-- AddForeignKey
ALTER TABLE "imo_private"."goal_settings" ADD CONSTRAINT "goal_settings_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE imo_private.goal_settings ADD CONSTRAINT goal_settings_valid_goal CHECK (daily_goal BETWEEN 1 AND 30);
ALTER TABLE imo_private.deletion_records ADD CONSTRAINT deletion_records_valid_kind
    CHECK (kind IN ('HISTORY', 'PROFILE', 'FAMILY_CLOSURE', 'FAMILY_PURGE')
        AND (kind IN ('HISTORY', 'PROFILE')) = (learner_id IS NOT NULL));

-- Families closed before this migration still need a closure reference.
INSERT INTO imo_private.deletion_records (kind, family_id, deleted_at)
SELECT 'FAMILY_CLOSURE', id, closed_at FROM imo_private.families WHERE closed_at IS NOT NULL;

ALTER TABLE imo_private.goal_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.deletion_records ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON imo_private.goal_settings TO imo_app;
GRANT UPDATE (daily_goal) ON imo_private.goal_settings TO imo_app;
GRANT SELECT ON imo_private.deletion_records TO imo_app;

CREATE POLICY goal_settings_family_read ON imo_private.goal_settings FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = goal_settings.family_id));
CREATE POLICY goal_settings_family_create ON imo_private.goal_settings FOR INSERT TO imo_app
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = goal_settings.family_id));
CREATE POLICY goal_settings_family_edit ON imo_private.goal_settings FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = goal_settings.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = goal_settings.family_id));

CREATE POLICY deletion_records_admin_read ON imo_private.deletion_records FOR SELECT TO imo_app
    USING (kind = 'HISTORY' AND EXISTS (
        SELECT 1 FROM imo_private.memberships m JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = deletion_records.family_id AND m.role = 'ADMIN' AND f.closed_at IS NULL));

-- Erase helpers. They check no permissions and are not granted to any runtime role: the
-- SECURITY DEFINER entry points below and the restore replay call them as the table owner.

-- Remove attempts, retry state and the activity derived from them, up to a cutoff. Profile,
-- settings, goals and paper assignments stay. Stored command results can hold child content, so
-- the family's learning-command receipts go too.
CREATE FUNCTION imo_private.erase_learner_history(target_learner uuid, cutoff timestamptz)
RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    DELETE FROM imo_private.family_action_receipts r
        USING imo_private.learners l
        WHERE l.id = target_learner AND r.family_id = l.family_id AND r.created_at <= cutoff
          AND r.action IN ('START_ATTEMPT', 'REVIEW_SAVE', 'REVIEW_NOTE_PUBLISH', 'RETRY_ASSIGN',
              'RETRY_SESSION_START', 'RETRY_ANSWER');
    DELETE FROM imo_private.retry_sessions WHERE learner_id = target_learner AND created_at <= cutoff;
    DELETE FROM imo_private.retry_items WHERE learner_id = target_learner AND entered_at <= cutoff;
    DELETE FROM imo_private.attempts WHERE learner_id = target_learner AND started_at <= cutoff;
END
$$;

CREATE FUNCTION imo_private.erase_learner(target_learner uuid)
RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    PERFORM imo_private.erase_learner_history(target_learner, 'infinity');
    DELETE FROM imo_private.family_action_receipts
        WHERE action = 'ADD_LEARNER' AND result ->> 'id' = target_learner::text;
    DELETE FROM imo_private.learners WHERE id = target_learner;
END
$$;

CREATE FUNCTION imo_private.erase_family(target_family uuid)
RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    DELETE FROM imo_private.aid_requests WHERE family_id = target_family;
    DELETE FROM imo_private.family_action_receipts WHERE family_id = target_family;
    DELETE FROM imo_private.family_notices WHERE family_id = target_family;
    DELETE FROM imo_private.accepted_answers WHERE family_id = target_family;
    DELETE FROM imo_private.admin_transfers WHERE family_id = target_family;
    DELETE FROM imo_private.invitations WHERE family_id = target_family;
    -- Attempts, settings, goals, assignments, notes and retry state cascade from learners.
    DELETE FROM imo_private.learners WHERE family_id = target_family;
    DELETE FROM imo_private.memberships WHERE family_id = target_family;
    DELETE FROM imo_private.families WHERE id = target_family;
END
$$;

-- Every closure path gets a reference, including departure by the last member.
CREATE FUNCTION imo_private.record_family_closure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    INSERT INTO imo_private.deletion_records (kind, family_id, deleted_at)
    SELECT 'FAMILY_CLOSURE', NEW.id, NEW.closed_at
    WHERE NOT EXISTS (SELECT 1 FROM imo_private.deletion_records
        WHERE family_id = NEW.id AND kind = 'FAMILY_CLOSURE');
    RETURN NEW;
END
$$;

CREATE TRIGGER families_record_closure AFTER UPDATE OF closed_at ON imo_private.families
    FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL)
    EXECUTE FUNCTION imo_private.record_family_closure();

-- Admin deletion of one learner's history or whole profile. Returns no row unless the caller is
-- the current ADMIN of the learner's family.
CREATE FUNCTION imo_private.delete_learner_data(target_learner uuid, history_only boolean)
RETURNS TABLE (history_revision integer, deleted_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
    actor uuid := nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid;
    target_family uuid := imo_private.lock_current_family();
    revision integer;
    removed_at timestamptz;
BEGIN
    IF target_family IS NULL OR NOT EXISTS (SELECT 1 FROM imo_private.memberships m
        WHERE m.family_id = target_family AND m.account_id = actor AND m.ended_at IS NULL AND m.role = 'ADMIN')
        THEN RETURN; END IF;
    SELECT l.history_revision + 1 INTO revision FROM imo_private.learners l
        WHERE l.id = target_learner AND l.family_id = target_family FOR UPDATE;
    IF revision IS NULL THEN RETURN; END IF;

    IF history_only THEN
        PERFORM imo_private.erase_learner_history(target_learner, 'infinity');
        UPDATE imo_private.learners l SET history_revision = revision WHERE l.id = target_learner;
    ELSE
        PERFORM imo_private.erase_learner(target_learner);
    END IF;
    removed_at := pg_catalog.clock_timestamp();
    INSERT INTO imo_private.deletion_records (kind, family_id, learner_id, history_revision, deleted_at)
        VALUES (CASE WHEN history_only THEN 'HISTORY' ELSE 'PROFILE' END, target_family, target_learner,
            CASE WHEN history_only THEN revision END, removed_at);
    INSERT INTO imo_private.family_audit_events (actor_id, target_id, action)
        VALUES (actor, target_learner,
            CASE WHEN history_only THEN 'DELETE_LEARNER_HISTORY' ELSE 'DELETE_LEARNER' END);
    RETURN QUERY SELECT revision, removed_at;
END
$$;

-- Scheduled purge of families closed for 30 days.
CREATE FUNCTION imo_private.purge_due_families(batch_size integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    target uuid;
    purged integer := 0;
BEGIN
    FOR target IN
        SELECT id FROM imo_private.families
        WHERE closed_at IS NOT NULL AND purge_at <= pg_catalog.clock_timestamp()
        ORDER BY purge_at
        LIMIT batch_size
        FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM imo_private.erase_family(target);
        INSERT INTO imo_private.deletion_records (kind, family_id, deleted_at)
            VALUES ('FAMILY_PURGE', target, pg_catalog.clock_timestamp());
        purged := purged + 1;
    END LOOP;
    RETURN purged;
END
$$;

-- Deletion references are copied outside the database so that they survive a restore.
CREATE FUNCTION imo_private.unexported_deletion_records(batch_size integer)
RETURNS SETOF imo_private.deletion_records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT * FROM imo_private.deletion_records WHERE exported_at IS NULL
    ORDER BY deleted_at, id LIMIT batch_size
$$;

CREATE FUNCTION imo_private.mark_deletion_records_exported(record_ids uuid[])
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
    UPDATE imo_private.deletion_records SET exported_at = pg_catalog.clock_timestamp()
    WHERE id = ANY(record_ids) AND exported_at IS NULL
$$;

-- Reapply one deletion reference to a restored database. Run by the owner before the restored
-- database serves families. Replaying a record twice changes nothing.
CREATE FUNCTION imo_private.replay_deletion_record(record_id uuid, record_kind text, record_family uuid,
    record_learner uuid, record_revision integer, record_deleted_at timestamptz)
RETURNS void
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
    INSERT INTO imo_private.deletion_records (id, kind, family_id, learner_id, history_revision, deleted_at, exported_at)
        VALUES (record_id, record_kind, record_family, record_learner, record_revision, record_deleted_at,
            pg_catalog.clock_timestamp())
        ON CONFLICT (id) DO NOTHING;
    IF record_kind = 'HISTORY' THEN
        PERFORM imo_private.erase_learner_history(record_learner, record_deleted_at);
        UPDATE imo_private.learners SET history_revision = greatest(history_revision, record_revision)
            WHERE id = record_learner;
    ELSIF record_kind = 'PROFILE' THEN
        PERFORM imo_private.erase_learner(record_learner);
    ELSIF record_kind = 'FAMILY_CLOSURE' THEN
        UPDATE imo_private.families SET closed_at = record_deleted_at,
            purge_at = record_deleted_at + interval '30 days'
            WHERE id = record_family AND closed_at IS NULL;
        UPDATE imo_private.memberships SET ended_at = record_deleted_at
            WHERE family_id = record_family AND ended_at IS NULL;
        UPDATE imo_private.invitations SET revoked_at = record_deleted_at
            WHERE family_id = record_family AND accepted_at IS NULL AND revoked_at IS NULL AND superseded_at IS NULL;
        UPDATE imo_private.admin_transfers SET cancelled_at = record_deleted_at
            WHERE family_id = record_family AND accepted_at IS NULL AND cancelled_at IS NULL;
    ELSIF record_kind = 'FAMILY_PURGE' THEN
        PERFORM imo_private.erase_family(record_family);
    ELSE
        RAISE EXCEPTION 'Unknown deletion record kind %', record_kind;
    END IF;
END
$$;

REVOKE ALL ON FUNCTION imo_private.erase_learner_history(uuid, timestamptz), imo_private.erase_learner(uuid),
    imo_private.erase_family(uuid), imo_private.record_family_closure(),
    imo_private.delete_learner_data(uuid, boolean), imo_private.purge_due_families(integer),
    imo_private.unexported_deletion_records(integer), imo_private.mark_deletion_records_exported(uuid[]),
    imo_private.replay_deletion_record(uuid, text, uuid, uuid, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.delete_learner_data(uuid, boolean) TO imo_app;
GRANT EXECUTE ON FUNCTION imo_private.purge_due_families(integer),
    imo_private.unexported_deletion_records(integer), imo_private.mark_deletion_records_exported(uuid[]) TO imo_worker;

COMMIT;
