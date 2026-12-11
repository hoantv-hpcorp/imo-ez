-- L3 parent insights: qualifying paper answers and active paper time per study day.

-- AlterTable
ALTER TABLE "imo_private"."attempt_answers" ADD COLUMN     "first_answered_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "imo_private"."attempt_activity_days" (
    "attempt_id" UUID NOT NULL,
    "study_date" DATE NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "active_ms" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attempt_activity_days_pkey" PRIMARY KEY ("attempt_id","study_date")
);

-- CreateIndex
CREATE INDEX "attempt_activity_days_family_id_idx" ON "imo_private"."attempt_activity_days"("family_id");

-- CreateIndex
CREATE INDEX "attempt_activity_days_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."attempt_activity_days"("attempt_id", "family_id", "paper_version_id");

-- AddForeignKey
ALTER TABLE "imo_private"."attempt_activity_days" ADD CONSTRAINT "attempt_activity_days_attempt_id_family_id_paper_version_i_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE imo_private.attempt_activity_days ADD CONSTRAINT attempt_activity_days_active_ms_nonnegative
    CHECK (active_ms >= 0);

-- Backfill. A saved nonblank answer counts as answered when it was last saved, which is the best
-- record available before this column existed. Earlier active time is credited to the start date.
UPDATE imo_private.attempt_answers
SET first_answered_at = updated_at
WHERE first_answered_at IS NULL
  AND (option_id IS NOT NULL OR (text_answer IS NOT NULL AND btrim(text_answer) <> ''));

INSERT INTO imo_private.attempt_activity_days (attempt_id, study_date, family_id, paper_version_id, active_ms, updated_at)
SELECT id, (started_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, family_id, paper_version_id, active_duration_ms, now()
FROM imo_private.attempts
WHERE active_duration_ms > 0;

-- Runtime access
GRANT UPDATE (first_answered_at) ON imo_private.attempt_answers TO imo_app;

ALTER TABLE imo_private.attempt_activity_days ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON imo_private.attempt_activity_days TO imo_app;

CREATE POLICY attempt_activity_days_family_read ON imo_private.attempt_activity_days FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempt_activity_days.family_id));

CREATE POLICY attempt_activity_days_family_create ON imo_private.attempt_activity_days FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.status = 'IN_PROGRESS'
    ));

CREATE POLICY attempt_activity_days_family_edit ON imo_private.attempt_activity_days FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.status = 'IN_PROGRESS'
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.status = 'IN_PROGRESS'
    ));

-- The Mock expiry worker closes the open interval of the overdue attempts it finalizes.
GRANT SELECT, INSERT, UPDATE ON imo_private.attempt_activity_days TO imo_worker;

CREATE POLICY attempt_activity_days_worker_mock_read ON imo_private.attempt_activity_days FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.mode = 'MOCK'
          AND a.deadline_at IS NOT NULL
    ));

CREATE POLICY attempt_activity_days_worker_mock_create ON imo_private.attempt_activity_days FOR INSERT TO imo_worker
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ));

CREATE POLICY attempt_activity_days_worker_mock_edit ON imo_private.attempt_activity_days FOR UPDATE TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = attempt_activity_days.attempt_id
          AND a.family_id = attempt_activity_days.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ));
