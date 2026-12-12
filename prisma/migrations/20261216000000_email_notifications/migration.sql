BEGIN;

-- L5 application email: per-account opt-ins, a delivery queue and the worker entry points.

-- CreateEnum
CREATE TYPE "imo_private"."email_kind" AS ENUM ('INVITATION', 'SUBMISSION', 'WEEKLY');
CREATE TYPE "imo_private"."email_status" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "imo_private"."invitations" ADD COLUMN     "locale" TEXT NOT NULL DEFAULT 'vi';

-- CreateTable
CREATE TABLE "imo_private"."notification_preferences" (
    "account_id" UUID NOT NULL,
    "weekly_since" TIMESTAMPTZ(6),
    "submission_since" TIMESTAMPTZ(6),
    "locale" TEXT NOT NULL DEFAULT 'vi',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "imo_private"."email_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "kind" "imo_private"."email_kind" NOT NULL,
    "logical_key" TEXT NOT NULL,
    "family_id" UUID NOT NULL,
    "account_id" UUID,
    "invitation_id" UUID,
    "invitation_revision" INTEGER,
    "attempt_id" UUID,
    "cutoff_at" TIMESTAMPTZ(6),
    "locale" TEXT NOT NULL DEFAULT 'vi',
    "status" "imo_private"."email_status" NOT NULL DEFAULT 'QUEUED',
    "attempt_count" SMALLINT NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ(6),
    "first_attempted_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "provider_message_id" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_deliveries_logical_key_key" ON "imo_private"."email_deliveries"("logical_key");
CREATE INDEX "email_deliveries_status_next_attempt_at_idx" ON "imo_private"."email_deliveries"("status", "next_attempt_at");
CREATE INDEX "email_deliveries_family_id_idx" ON "imo_private"."email_deliveries"("family_id");
CREATE INDEX "email_deliveries_account_id_kind_created_at_idx" ON "imo_private"."email_deliveries"("account_id", "kind", "created_at");
CREATE INDEX "email_deliveries_invitation_id_idx" ON "imo_private"."email_deliveries"("invitation_id");
CREATE INDEX "email_deliveries_attempt_id_idx" ON "imo_private"."email_deliveries"("attempt_id");

-- AddForeignKey
ALTER TABLE "imo_private"."notification_preferences" ADD CONSTRAINT "notification_preferences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "imo_private"."email_deliveries" ADD CONSTRAINT "email_deliveries_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "imo_private"."email_deliveries" ADD CONSTRAINT "email_deliveries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "imo_private"."email_deliveries" ADD CONSTRAINT "email_deliveries_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "imo_private"."invitations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "imo_private"."email_deliveries" ADD CONSTRAINT "email_deliveries_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE imo_private.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.email_deliveries ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON imo_private.notification_preferences TO imo_app;
GRANT UPDATE (weekly_since, submission_since, locale, updated_at) ON imo_private.notification_preferences TO imo_app;
GRANT SELECT ON imo_private.email_deliveries TO imo_app;
GRANT UPDATE (locale) ON imo_private.invitations TO imo_app;

CREATE POLICY notification_preferences_own ON imo_private.notification_preferences FOR ALL TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid))
    WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));
CREATE POLICY email_deliveries_recipient_read ON imo_private.email_deliveries FOR SELECT TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));

-- Invitations queued before this migration were never sent, so show them as failed and resendable.
UPDATE imo_private.invitations SET delivery_state = 'FAILED'
    WHERE delivery_state = 'QUEUED' AND accepted_at IS NULL AND revoked_at IS NULL AND superseded_at IS NULL;

-- Each invitation revision queues one email in the transaction that wrote it.
CREATE FUNCTION imo_private.enqueue_invitation_email()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    INSERT INTO imo_private.email_deliveries
        (kind, logical_key, family_id, invitation_id, invitation_revision, locale)
    VALUES ('INVITATION', 'invitation:' || NEW.id || ':' || NEW.delivery_revision, NEW.family_id, NEW.id,
        NEW.delivery_revision, NEW.locale)
    ON CONFLICT (logical_key) DO NOTHING;
    RETURN NEW;
END
$$;

CREATE TRIGGER invitations_enqueue_email AFTER INSERT OR UPDATE OF delivery_revision ON imo_private.invitations
    FOR EACH ROW EXECUTE FUNCTION imo_private.enqueue_invitation_email();

-- Manual submit and deadline expiry both pass through this update, so the notification commits
-- with the grades. One per opted-in current account and attempt.
CREATE FUNCTION imo_private.enqueue_submission_emails()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
    INSERT INTO imo_private.email_deliveries (kind, logical_key, family_id, account_id, attempt_id, locale)
    SELECT 'SUBMISSION', 'submission:' || m.account_id || ':' || NEW.id, NEW.family_id, m.account_id, NEW.id, p.locale
    FROM imo_private.memberships m
    JOIN imo_private.families f ON f.id = m.family_id AND f.closed_at IS NULL
    JOIN imo_private.notification_preferences p ON p.account_id = m.account_id AND p.submission_since IS NOT NULL
    WHERE m.family_id = NEW.family_id AND m.ended_at IS NULL
    ON CONFLICT (logical_key) DO NOTHING;
    RETURN NEW;
END
$$;

CREATE TRIGGER attempts_enqueue_email AFTER UPDATE OF status ON imo_private.attempts
    FOR EACH ROW WHEN (OLD.status = 'IN_PROGRESS' AND NEW.status <> 'IN_PROGRESS')
    EXECUTE FUNCTION imo_private.enqueue_submission_emails();

-- Queue the summary for the latest Sunday 18:00 study-time cutoff. A run more than two days late
-- skips that week instead of sending a stale report.
CREATE FUNCTION imo_private.enqueue_weekly_emails(as_of timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    local_now timestamp := as_of AT TIME ZONE 'Asia/Ho_Chi_Minh';
    local_cutoff timestamp := pg_catalog.date_trunc('week', local_now) + interval '6 days 18 hours';
    cutoff timestamptz;
    queued integer;
BEGIN
    IF local_cutoff > local_now THEN local_cutoff := local_cutoff - interval '7 days'; END IF;
    IF local_now - local_cutoff > interval '48 hours' THEN RETURN 0; END IF;
    cutoff := local_cutoff AT TIME ZONE 'Asia/Ho_Chi_Minh';

    INSERT INTO imo_private.email_deliveries (kind, logical_key, family_id, account_id, cutoff_at, locale)
    SELECT 'WEEKLY', 'weekly:' || m.account_id || ':' || pg_catalog.to_char(local_cutoff, 'YYYY-MM-DD'),
        m.family_id, m.account_id, cutoff, p.locale
    FROM imo_private.memberships m
    JOIN imo_private.families f ON f.id = m.family_id AND f.closed_at IS NULL
    JOIN imo_private.notification_preferences p ON p.account_id = m.account_id AND p.weekly_since <= cutoff
    WHERE m.ended_at IS NULL AND m.started_at <= cutoff
    ON CONFLICT (logical_key) DO NOTHING;
    GET DIAGNOSTICS queued = ROW_COUNT;
    RETURN queued;
END
$$;

-- Lease the next due email, or the one for a given invitation. Deliveries that can no longer be
-- retried safely fail first: the provider remembers an idempotency key for 24 hours.
CREATE FUNCTION imo_private.claim_email_delivery(only_invitation uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    instant timestamptz := pg_catalog.clock_timestamp();
    claimed uuid;
BEGIN
    WITH expired AS (
        UPDATE imo_private.email_deliveries d
        SET status = 'FAILED', finished_at = instant, lease_until = NULL, last_error = 'EXPIRED'
        WHERE (d.status = 'QUEUED' OR (d.status = 'SENDING' AND d.lease_until < instant))
            AND (d.attempt_count >= 3
                OR d.first_attempted_at < instant - interval '23 hours'
                OR (d.first_attempted_at IS NULL AND d.created_at < instant - interval '24 hours'))
        RETURNING d.invitation_id, d.invitation_revision
    )
    UPDATE imo_private.invitations i SET delivery_state = 'FAILED'
        FROM expired e WHERE i.id = e.invitation_id AND i.delivery_revision = e.invitation_revision;

    UPDATE imo_private.email_deliveries
    SET status = 'SENDING', attempt_count = attempt_count + 1, lease_until = instant + interval '2 minutes',
        first_attempted_at = coalesce(first_attempted_at, instant)
    WHERE id = (
        SELECT d.id FROM imo_private.email_deliveries d
        WHERE (only_invitation IS NULL OR d.invitation_id = only_invitation)
            AND ((d.status = 'QUEUED' AND d.next_attempt_at <= instant)
                OR (d.status = 'SENDING' AND d.lease_until < instant))
        -- One invitation can hold an older due retry: take its latest revision first.
        ORDER BY CASE WHEN only_invitation IS NOT NULL THEN d.invitation_revision END DESC, d.next_attempt_at, d.id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    )
    RETURNING id INTO claimed;
    RETURN claimed;
END
$$;

-- Recheck eligibility immediately before sending and return the message inputs. Returns NULL when
-- the email must not be sent. The inputs depend only on records as of the event, so a retry under
-- the same idempotency key renders the same message.
CREATE FUNCTION imo_private.email_delivery_input(delivery_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    d imo_private.email_deliveries%ROWTYPE;
    recipient text;
    result jsonb;
BEGIN
    SELECT * INTO d FROM imo_private.email_deliveries WHERE id = delivery_id;
    IF NOT FOUND THEN RETURN NULL; END IF;

    IF d.kind = 'INVITATION' THEN
        SELECT pg_catalog.jsonb_build_object('kind', d.kind, 'locale', d.locale, 'to', i.email_key,
                'familyLabel', i.family_label)
        INTO result
        FROM imo_private.invitations i
        JOIN imo_private.families f ON f.id = i.family_id AND f.closed_at IS NULL
        WHERE i.id = d.invitation_id AND i.delivery_revision = d.invitation_revision
            AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.superseded_at IS NULL
            AND i.expires_at > pg_catalog.clock_timestamp();
        RETURN result;
    END IF;

    SELECT a.display_label INTO recipient
    FROM imo_private.memberships m
    JOIN imo_private.families f ON f.id = m.family_id AND f.closed_at IS NULL
    JOIN imo_private.accounts a ON a.id = m.account_id
    JOIN imo_private.notification_preferences p ON p.account_id = m.account_id
    WHERE m.account_id = d.account_id AND m.family_id = d.family_id AND m.ended_at IS NULL
        AND CASE d.kind WHEN 'WEEKLY' THEN p.weekly_since IS NOT NULL ELSE p.submission_since IS NOT NULL END;
    IF recipient IS NULL THEN RETURN NULL; END IF;

    IF d.kind = 'SUBMISSION' THEN
        SELECT pg_catalog.jsonb_build_object('kind', d.kind, 'locale', d.locale, 'to', recipient,
                'attemptId', a.id, 'learner', l.nickname,
                'paper', pg_catalog.jsonb_build_object('competitionCode', p.competition_code, 'grade', v.grade,
                    'round', v.round, 'title', v.title, 'number', v.number))
        INTO result
        FROM imo_private.attempts a
        JOIN imo_private.learners l ON l.id = a.learner_id AND l.family_id = a.family_id
        JOIN imo_private.papers p ON p.id = a.paper_id
        JOIN imo_private.paper_versions v ON v.id = a.paper_version_id
        WHERE a.id = d.attempt_id AND a.family_id = d.family_id AND a.status <> 'IN_PROGRESS';
        RETURN result;
    END IF;

    -- Weekly: the seven days up to the cutoff, with grades as committed by then. Topics to practise
    -- use the dashboard rule: at least five outcomes and under 80% correct.
    WITH submitted AS (
        SELECT a.id, a.learner_id, a.paper_id, a.paper_version_id, a.submitted_at, a.max_points,
            coalesce(r.effective_points, a.system_points) AS points, r.overrides
        FROM imo_private.attempts a
        LEFT JOIN LATERAL (
            SELECT rr.effective_points, rr.overrides FROM imo_private.review_revisions rr
            WHERE rr.attempt_id = a.id AND rr.committed_at <= d.cutoff_at
            ORDER BY rr.revision DESC LIMIT 1
        ) r ON true
        WHERE a.family_id = d.family_id AND a.status <> 'IN_PROGRESS'
            AND a.submitted_at > d.cutoff_at - interval '7 days' AND a.submitted_at <= d.cutoff_at
    ), outcomes AS (
        SELECT s.learner_id, q.topic,
            coalesce((SELECT o ->> 'verdict' FROM pg_catalog.jsonb_array_elements(s.overrides) o
                WHERE o ->> 'questionId' = g.question_version_id::text), g.verdict::text) = 'CORRECT' AS correct
        FROM submitted s
        JOIN imo_private.system_grades g ON g.attempt_id = s.id
        JOIN imo_private.question_versions q ON q.id = g.question_version_id
        WHERE pg_catalog.btrim(q.topic) <> ''
    ), weak AS (
        SELECT learner_id, topic,
            pg_catalog.row_number() OVER (PARTITION BY learner_id ORDER BY pg_catalog.avg(correct::int), topic) AS place
        FROM outcomes
        GROUP BY learner_id, topic
        HAVING pg_catalog.count(*) >= 5 AND pg_catalog.avg(correct::int) < 0.8
    )
    SELECT pg_catalog.jsonb_build_object('kind', d.kind, 'locale', d.locale, 'to', recipient,
        'cutoffAt', d.cutoff_at,
        'learners', pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'nickname', l.nickname,
            'topics', coalesce((SELECT pg_catalog.jsonb_agg(w.topic ORDER BY w.place)
                FROM weak w WHERE w.learner_id = l.id AND w.place <= 3), '[]'::jsonb),
            'papers', coalesce((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                    'competitionCode', p.competition_code, 'grade', v.grade, 'round', v.round, 'title', v.title,
                    'number', v.number, 'points', s.points::text, 'maxPoints', s.max_points::text)
                    ORDER BY s.submitted_at, s.id)
                FROM submitted s
                JOIN imo_private.papers p ON p.id = s.paper_id
                JOIN imo_private.paper_versions v ON v.id = s.paper_version_id
                WHERE s.learner_id = l.id), '[]'::jsonb)
        ) ORDER BY l.created_at, l.id))
    INTO result
    FROM imo_private.learners l
    WHERE l.family_id = d.family_id AND l.created_at <= d.cutoff_at
    HAVING pg_catalog.count(*) > 0;
    RETURN result;
END
$$;

-- Record one send. A temporary failure retries after 5 and then 30 minutes. An invitation resend
-- extends the expiry only once its email has been accepted.
CREATE FUNCTION imo_private.finish_email_delivery(delivery_id uuid, outcome text, message_id text, error_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
    d imo_private.email_deliveries%ROWTYPE;
    instant timestamptz := pg_catalog.clock_timestamp();
    next_status imo_private.email_status;
BEGIN
    IF outcome NOT IN ('SENT', 'RETRY', 'FAILED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Unknown delivery outcome %', outcome;
    END IF;
    SELECT * INTO d FROM imo_private.email_deliveries WHERE id = delivery_id AND status = 'SENDING' FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    next_status := CASE
        WHEN outcome = 'RETRY' AND d.attempt_count < 3 THEN 'QUEUED'
        WHEN outcome = 'RETRY' THEN 'FAILED'
        ELSE outcome::imo_private.email_status END;

    UPDATE imo_private.email_deliveries SET status = next_status, lease_until = NULL,
        next_attempt_at = CASE WHEN next_status = 'QUEUED'
            THEN instant + CASE WHEN d.attempt_count = 1 THEN interval '5 minutes' ELSE interval '30 minutes' END
            ELSE next_attempt_at END,
        finished_at = CASE WHEN next_status = 'QUEUED' THEN NULL ELSE instant END,
        provider_message_id = message_id, last_error = error_code
    WHERE id = delivery_id;

    IF d.kind = 'INVITATION' AND outcome <> 'CANCELLED' THEN
        UPDATE imo_private.invitations SET
            delivery_state = CASE WHEN outcome = 'SENT' THEN 'SENT'
                ELSE 'FAILED' END::imo_private.invitation_delivery_state,
            expires_at = CASE WHEN outcome = 'SENT' AND d.invitation_revision > 1
                THEN instant + interval '7 days' ELSE expires_at END
        WHERE id = d.invitation_id AND delivery_revision = d.invitation_revision
            AND accepted_at IS NULL AND revoked_at IS NULL AND superseded_at IS NULL;
    END IF;
END
$$;

REVOKE ALL ON FUNCTION imo_private.enqueue_invitation_email(), imo_private.enqueue_submission_emails(),
    imo_private.enqueue_weekly_emails(timestamptz), imo_private.claim_email_delivery(uuid),
    imo_private.email_delivery_input(uuid), imo_private.finish_email_delivery(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.enqueue_weekly_emails(timestamptz), imo_private.claim_email_delivery(uuid),
    imo_private.email_delivery_input(uuid), imo_private.finish_email_delivery(uuid, text, text, text) TO imo_worker;

COMMIT;
