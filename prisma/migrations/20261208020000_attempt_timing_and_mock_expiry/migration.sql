BEGIN;

-- AlterTable: add foreground activity tracking fields to attempts
ALTER TABLE "imo_private"."attempts"
    ADD COLUMN "active_duration_ms" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "active_session_id" TEXT,
    ADD COLUMN "active_question_id" UUID,
    ADD COLUMN "last_activity_at" TIMESTAMPTZ(6);

ALTER TABLE imo_private.attempts
    ADD CONSTRAINT attempts_non_negative_duration
    CHECK (active_duration_seconds >= 0 AND active_duration_ms >= 0);

-- CreateTable: per-question foreground activity totals
CREATE TABLE "imo_private"."question_activities" (
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "active_ms" INTEGER NOT NULL DEFAULT 0,
    "active_seconds" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "question_activities_pkey" PRIMARY KEY ("attempt_id","question_version_id")
);

ALTER TABLE imo_private.question_activities
    ADD CONSTRAINT question_activities_non_negative
    CHECK (active_ms >= 0 AND active_seconds >= 0);

-- CreateTable: per-client-session deduplication state for activity heartbeats
CREATE TABLE "imo_private"."attempt_activity_sessions" (
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "client_session_id" TEXT NOT NULL,
    "accepted_sequence" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attempt_activity_sessions_pkey" PRIMARY KEY ("attempt_id","client_session_id")
);

ALTER TABLE imo_private.attempt_activity_sessions
    ADD CONSTRAINT attempt_activity_sessions_valid
    CHECK (char_length(client_session_id) BETWEEN 1 AND 128 AND accepted_sequence >= 0);

-- CreateIndex
CREATE INDEX "attempts_paper_version_id_active_question_id_idx" ON "imo_private"."attempts"("paper_version_id", "active_question_id");

-- CreateIndex (partial index for overdue Mock Exam expiry sweep)
CREATE INDEX "attempts_overdue_mock_idx" ON "imo_private"."attempts"("deadline_at") WHERE ("status" = 'IN_PROGRESS' AND "mode" = 'MOCK');

-- CreateIndex
CREATE INDEX "question_activities_family_id_idx" ON "imo_private"."question_activities"("family_id");
CREATE INDEX "question_activities_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."question_activities"("attempt_id", "family_id", "paper_version_id");
CREATE INDEX "question_activities_paper_version_id_question_version_id_idx" ON "imo_private"."question_activities"("paper_version_id", "question_version_id");

-- CreateIndex
CREATE INDEX "attempt_activity_sessions_family_id_idx" ON "imo_private"."attempt_activity_sessions"("family_id");
CREATE INDEX "attempt_activity_sessions_attempt_id_family_id_paper_versio_idx" ON "imo_private"."attempt_activity_sessions"("attempt_id", "family_id", "paper_version_id");

-- AddForeignKey
ALTER TABLE "imo_private"."attempts"
    ADD CONSTRAINT "attempts_paper_version_id_active_question_id_fkey"
    FOREIGN KEY ("paper_version_id", "active_question_id")
    REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id")
    ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "imo_private"."question_activities"
    ADD CONSTRAINT "question_activities_attempt_id_family_id_paper_version_id_fkey"
    FOREIGN KEY ("attempt_id", "family_id", "paper_version_id")
    REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "imo_private"."question_activities"
    ADD CONSTRAINT "question_activities_paper_version_id_question_version_id_fkey"
    FOREIGN KEY ("paper_version_id", "question_version_id")
    REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "imo_private"."attempt_activity_sessions"
    ADD CONSTRAINT "attempt_activity_sessions_attempt_id_family_id_paper_versi_fkey"
    FOREIGN KEY ("attempt_id", "family_id", "paper_version_id")
    REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security
ALTER TABLE imo_private.question_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.attempt_activity_sessions ENABLE ROW LEVEL SECURITY;

-- Runtime privileges for imo_app
GRANT UPDATE (active_duration_seconds, active_duration_ms, active_session_id, active_question_id, last_activity_at)
    ON imo_private.attempts TO imo_app;

GRANT SELECT, INSERT, UPDATE ON imo_private.question_activities TO imo_app;
GRANT SELECT, INSERT, UPDATE ON imo_private.attempt_activity_sessions TO imo_app;

-- imo_app policies for question_activities
CREATE POLICY question_activities_family_read ON imo_private.question_activities FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = question_activities.family_id));

CREATE POLICY question_activities_family_create ON imo_private.question_activities FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.status = 'IN_PROGRESS'
    ));

CREATE POLICY question_activities_family_edit ON imo_private.question_activities FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.status = 'IN_PROGRESS'
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.status = 'IN_PROGRESS'
    ));

-- imo_app policies for attempt_activity_sessions
CREATE POLICY attempt_activity_sessions_family_read ON imo_private.attempt_activity_sessions FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempt_activity_sessions.family_id));

CREATE POLICY attempt_activity_sessions_family_create ON imo_private.attempt_activity_sessions FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_sessions.attempt_id
          AND a.family_id = attempt_activity_sessions.family_id
          AND a.status = 'IN_PROGRESS'
    ));

CREATE POLICY attempt_activity_sessions_family_edit ON imo_private.attempt_activity_sessions FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_sessions.attempt_id
          AND a.family_id = attempt_activity_sessions.family_id
          AND a.status = 'IN_PROGRESS'
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_activity_sessions.attempt_id
          AND a.family_id = attempt_activity_sessions.family_id
          AND a.status = 'IN_PROGRESS'
    ));

-- Narrow worker privileges for scheduled Mock Exam expiry sweep
GRANT USAGE ON SCHEMA imo_private TO imo_worker;
GRANT SELECT ON imo_private.paper_questions TO imo_worker;
GRANT SELECT (id, type, points, content, answer) ON imo_private.question_versions TO imo_worker;
GRANT SELECT ON imo_private.attempt_answers TO imo_worker;
GRANT SELECT ON imo_private.accepted_answers TO imo_worker;
GRANT SELECT ON imo_private.attempts TO imo_worker;
GRANT UPDATE (status, submitted_at, submission_reason, system_points, effective_points, max_points, active_duration_seconds, active_duration_ms, active_session_id, active_question_id, last_activity_at)
    ON imo_private.attempts TO imo_worker;
GRANT SELECT, INSERT ON imo_private.system_grades TO imo_worker;
GRANT SELECT, INSERT, UPDATE ON imo_private.question_activities TO imo_worker;

-- imo_worker RLS policies (strictly limited to overdue Mock Exams)
CREATE POLICY attempts_worker_mock_read ON imo_private.attempts FOR SELECT TO imo_worker
    USING (mode = 'MOCK' AND deadline_at IS NOT NULL);

CREATE POLICY attempts_worker_mock_expire ON imo_private.attempts FOR UPDATE TO imo_worker
    USING (status = 'IN_PROGRESS'
        AND mode = 'MOCK'
        AND deadline_at IS NOT NULL
        AND clock_timestamp() >= deadline_at)
    WITH CHECK (status = 'SUBMITTED'
        AND submission_reason = 'DEADLINE');

CREATE POLICY attempt_answers_worker_mock_read ON imo_private.attempt_answers FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = attempt_answers.attempt_id
          AND a.family_id = attempt_answers.family_id
          AND a.mode = 'MOCK'
          AND a.deadline_at IS NOT NULL
    ));

CREATE POLICY accepted_answers_worker_read ON imo_private.accepted_answers FOR SELECT TO imo_worker
    USING (removed_at IS NULL);

CREATE POLICY system_grades_worker_mock_read ON imo_private.system_grades FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = system_grades.attempt_id
          AND a.family_id = system_grades.family_id
          AND a.mode = 'MOCK'
          AND a.deadline_at IS NOT NULL
    ));

CREATE POLICY system_grades_worker_mock_create ON imo_private.system_grades FOR INSERT TO imo_worker
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = system_grades.attempt_id
          AND a.family_id = system_grades.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));

CREATE POLICY question_activities_worker_mock_read ON imo_private.question_activities FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.mode = 'MOCK'
          AND a.deadline_at IS NOT NULL
    ));

CREATE POLICY question_activities_worker_mock_create ON imo_private.question_activities FOR INSERT TO imo_worker
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ));

CREATE POLICY question_activities_worker_mock_edit ON imo_private.question_activities FOR UPDATE TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = question_activities.attempt_id
          AND a.family_id = question_activities.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'IN_PROGRESS'
          AND a.deadline_at IS NOT NULL
          AND clock_timestamp() >= a.deadline_at
    ));

COMMIT;
