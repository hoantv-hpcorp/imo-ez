BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."retry_item_status" AS ENUM ('ACTIVE', 'GRADUATED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "imo_private"."retry_source_kind" AS ENUM ('AUTOMATIC', 'MANUAL');

-- CreateTable
CREATE TABLE "imo_private"."paper_assignments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "paper_id" UUID NOT NULL,
    "assigned_by_account_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fulfilled_at" TIMESTAMPTZ(6),
    "fulfilled_attempt_id" UUID,

    CONSTRAINT "paper_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."parent_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "author_account_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "parent_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."retry_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "status" "imo_private"."retry_item_status" NOT NULL DEFAULT 'ACTIVE',
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "manual_priority" BOOLEAN NOT NULL DEFAULT false,
    "entered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correct_streak" INTEGER NOT NULL DEFAULT 0,
    "streak_day" DATE,
    "coached_day" DATE,
    "graduated_at" TIMESTAMPTZ(6),
    "butterfly_earned_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retry_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."retry_sources" (
    "retry_item_id" UUID NOT NULL,
    "kind" "imo_private"."retry_source_kind" NOT NULL,
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "cycle" INTEGER NOT NULL,
    "assigned_by_account_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retry_sources_pkey" PRIMARY KEY ("retry_item_id","kind","attempt_id")
);

-- CreateTable
CREATE TABLE "imo_private"."retry_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "study_date" DATE NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retry_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."retry_session_items" (
    "session_id" UUID NOT NULL,
    "retry_item_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "source_attempt_id" UUID NOT NULL,
    "parent_assigned" BOOLEAN NOT NULL,
    "hint_step" INTEGER NOT NULL DEFAULT 0,
    "last_incorrect_at" TIMESTAMPTZ(6),
    "revealed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "retry_session_items_pkey" PRIMARY KEY ("session_id","retry_item_id")
);

-- CreateTable
CREATE TABLE "imo_private"."retry_responses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "session_id" UUID NOT NULL,
    "retry_item_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "option_id" TEXT,
    "text_answer" TEXT,
    "verdict" "imo_private"."system_verdict" NOT NULL,
    "coached" BOOLEAN NOT NULL,
    "streak_after" INTEGER NOT NULL,
    "graduated" BOOLEAN NOT NULL DEFAULT false,
    "study_date" DATE NOT NULL,
    "answered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retry_responses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "paper_assignments_family_id_idx" ON "imo_private"."paper_assignments"("family_id");

-- CreateIndex
CREATE INDEX "paper_assignments_learner_id_family_id_idx" ON "imo_private"."paper_assignments"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "paper_assignments_paper_id_idx" ON "imo_private"."paper_assignments"("paper_id");

-- CreateIndex
CREATE INDEX "paper_assignments_assigned_by_account_id_idx" ON "imo_private"."paper_assignments"("assigned_by_account_id");

-- CreateIndex
CREATE INDEX "paper_assignments_fulfilled_attempt_id_idx" ON "imo_private"."paper_assignments"("fulfilled_attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_assignments_open_key" ON "imo_private"."paper_assignments"("learner_id", "paper_id") WHERE ("fulfilled_at" IS NULL);

-- CreateIndex
CREATE INDEX "parent_notes_family_id_idx" ON "imo_private"."parent_notes"("family_id");

-- CreateIndex
CREATE INDEX "parent_notes_learner_id_family_id_idx" ON "imo_private"."parent_notes"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "parent_notes_learner_id_published_at_idx" ON "imo_private"."parent_notes"("learner_id", "published_at");

-- CreateIndex
CREATE INDEX "parent_notes_attempt_id_published_at_idx" ON "imo_private"."parent_notes"("attempt_id", "published_at");

-- CreateIndex
CREATE INDEX "parent_notes_author_account_id_idx" ON "imo_private"."parent_notes"("author_account_id");

-- CreateIndex
CREATE INDEX "retry_items_family_id_idx" ON "imo_private"."retry_items"("family_id");

-- CreateIndex
CREATE INDEX "retry_items_learner_id_family_id_idx" ON "imo_private"."retry_items"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_items_learner_id_status_due_at_idx" ON "imo_private"."retry_items"("learner_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "retry_items_question_version_id_idx" ON "imo_private"."retry_items"("question_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "retry_items_learner_id_question_version_id_key" ON "imo_private"."retry_items"("learner_id", "question_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "retry_items_id_family_id_key" ON "imo_private"."retry_items"("id", "family_id");

-- CreateIndex
CREATE INDEX "retry_sources_family_id_idx" ON "imo_private"."retry_sources"("family_id");

-- CreateIndex
CREATE INDEX "retry_sources_retry_item_id_family_id_idx" ON "imo_private"."retry_sources"("retry_item_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_sources_attempt_id_idx" ON "imo_private"."retry_sources"("attempt_id");

-- CreateIndex
CREATE INDEX "retry_sessions_family_id_idx" ON "imo_private"."retry_sessions"("family_id");

-- CreateIndex
CREATE INDEX "retry_sessions_learner_id_family_id_idx" ON "imo_private"."retry_sessions"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_sessions_learner_id_created_at_idx" ON "imo_private"."retry_sessions"("learner_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "retry_sessions_id_family_id_key" ON "imo_private"."retry_sessions"("id", "family_id");

-- CreateIndex
CREATE INDEX "retry_session_items_family_id_idx" ON "imo_private"."retry_session_items"("family_id");

-- CreateIndex
CREATE INDEX "retry_session_items_session_id_family_id_idx" ON "imo_private"."retry_session_items"("session_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_session_items_retry_item_id_family_id_idx" ON "imo_private"."retry_session_items"("retry_item_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_session_items_source_attempt_id_idx" ON "imo_private"."retry_session_items"("source_attempt_id");

-- CreateIndex
CREATE UNIQUE INDEX "retry_session_items_session_id_question_version_id_key" ON "imo_private"."retry_session_items"("session_id", "question_version_id");

-- CreateIndex
CREATE INDEX "retry_responses_family_id_idx" ON "imo_private"."retry_responses"("family_id");

-- CreateIndex
CREATE INDEX "retry_responses_session_id_family_id_idx" ON "imo_private"."retry_responses"("session_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_responses_retry_item_id_family_id_idx" ON "imo_private"."retry_responses"("retry_item_id", "family_id");

-- CreateIndex
CREATE INDEX "retry_responses_retry_item_id_answered_at_idx" ON "imo_private"."retry_responses"("retry_item_id", "answered_at");

-- AddForeignKey
ALTER TABLE "imo_private"."paper_assignments" ADD CONSTRAINT "paper_assignments_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_assignments" ADD CONSTRAINT "paper_assignments_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_assignments" ADD CONSTRAINT "paper_assignments_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "imo_private"."papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_assignments" ADD CONSTRAINT "paper_assignments_assigned_by_account_id_fkey" FOREIGN KEY ("assigned_by_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_assignments" ADD CONSTRAINT "paper_assignments_fulfilled_attempt_id_fkey" FOREIGN KEY ("fulfilled_attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."parent_notes" ADD CONSTRAINT "parent_notes_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."parent_notes" ADD CONSTRAINT "parent_notes_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."parent_notes" ADD CONSTRAINT "parent_notes_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."parent_notes" ADD CONSTRAINT "parent_notes_author_account_id_fkey" FOREIGN KEY ("author_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_items" ADD CONSTRAINT "retry_items_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_items" ADD CONSTRAINT "retry_items_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_items" ADD CONSTRAINT "retry_items_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_sources" ADD CONSTRAINT "retry_sources_retry_item_id_family_id_fkey" FOREIGN KEY ("retry_item_id", "family_id") REFERENCES "imo_private"."retry_items"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_sources" ADD CONSTRAINT "retry_sources_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_sessions" ADD CONSTRAINT "retry_sessions_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_sessions" ADD CONSTRAINT "retry_sessions_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_session_items" ADD CONSTRAINT "retry_session_items_session_id_family_id_fkey" FOREIGN KEY ("session_id", "family_id") REFERENCES "imo_private"."retry_sessions"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_session_items" ADD CONSTRAINT "retry_session_items_retry_item_id_family_id_fkey" FOREIGN KEY ("retry_item_id", "family_id") REFERENCES "imo_private"."retry_items"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_session_items" ADD CONSTRAINT "retry_session_items_source_attempt_id_fkey" FOREIGN KEY ("source_attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_responses" ADD CONSTRAINT "retry_responses_session_id_family_id_fkey" FOREIGN KEY ("session_id", "family_id") REFERENCES "imo_private"."retry_sessions"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."retry_responses" ADD CONSTRAINT "retry_responses_retry_item_id_family_id_fkey" FOREIGN KEY ("retry_item_id", "family_id") REFERENCES "imo_private"."retry_items"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Constraints
ALTER TABLE imo_private.parent_notes ADD CONSTRAINT parent_notes_valid_text
    CHECK (text = btrim(text) AND char_length(text) BETWEEN 1 AND 240);

ALTER TABLE imo_private.paper_assignments ADD CONSTRAINT paper_assignments_valid_fulfillment
    CHECK (fulfilled_attempt_id IS NULL OR fulfilled_at IS NOT NULL);

ALTER TABLE imo_private.retry_items ADD CONSTRAINT retry_items_valid_state
    CHECK (cycle >= 1
        AND correct_streak BETWEEN 0 AND 2
        AND (correct_streak = 0 OR streak_day IS NOT NULL)
        AND (status <> 'GRADUATED' OR (graduated_at IS NOT NULL AND butterfly_earned_at IS NOT NULL)));

ALTER TABLE imo_private.retry_sources ADD CONSTRAINT retry_sources_valid_state
    CHECK (cycle >= 1 AND (kind = 'AUTOMATIC') = (assigned_by_account_id IS NULL));

ALTER TABLE imo_private.retry_session_items ADD CONSTRAINT retry_session_items_valid_state
    CHECK (position BETWEEN 1 AND 5
        AND hint_step >= 0
        AND (revealed_at IS NULL OR last_incorrect_at IS NOT NULL));

ALTER TABLE imo_private.retry_responses ADD CONSTRAINT retry_responses_valid_response
    CHECK (NOT (option_id IS NOT NULL AND text_answer IS NOT NULL)
        AND (option_id IS NULL OR char_length(btrim(option_id)) BETWEEN 1 AND 32)
        AND (text_answer IS NULL OR char_length(text_answer) <= 200)
        AND streak_after BETWEEN 0 AND 2);

-- Row Level Security
ALTER TABLE imo_private.paper_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.parent_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.retry_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.retry_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.retry_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.retry_session_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.retry_responses ENABLE ROW LEVEL SECURITY;

-- Runtime privileges
GRANT SELECT, INSERT ON imo_private.paper_assignments TO imo_app;
GRANT UPDATE (fulfilled_at, fulfilled_attempt_id) ON imo_private.paper_assignments TO imo_app;

GRANT SELECT, INSERT ON imo_private.parent_notes TO imo_app;

GRANT SELECT, INSERT ON imo_private.retry_items TO imo_app;
GRANT UPDATE (status, cycle, manual_priority, entered_at, due_at, correct_streak, streak_day,
    coached_day, graduated_at, butterfly_earned_at, updated_at)
    ON imo_private.retry_items TO imo_app;

GRANT SELECT, INSERT, DELETE ON imo_private.retry_sources TO imo_app;
GRANT UPDATE (cycle, assigned_by_account_id, created_at) ON imo_private.retry_sources TO imo_app;

GRANT SELECT, INSERT ON imo_private.retry_sessions TO imo_app;

GRANT SELECT, INSERT ON imo_private.retry_session_items TO imo_app;
GRANT UPDATE (hint_step, last_incorrect_at, revealed_at, completed_at)
    ON imo_private.retry_session_items TO imo_app;

GRANT SELECT, INSERT ON imo_private.retry_responses TO imo_app;

-- Paper assignments
CREATE POLICY paper_assignments_family_read ON imo_private.paper_assignments FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = paper_assignments.family_id));
CREATE POLICY paper_assignments_family_create ON imo_private.paper_assignments FOR INSERT TO imo_app
    WITH CHECK (assigned_by_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND fulfilled_at IS NULL
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = paper_assignments.family_id));
CREATE POLICY paper_assignments_family_fulfill ON imo_private.paper_assignments FOR UPDATE TO imo_app
    USING (fulfilled_at IS NULL
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = paper_assignments.family_id))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = paper_assignments.fulfilled_attempt_id
          AND a.family_id = paper_assignments.family_id
          AND a.learner_id = paper_assignments.learner_id
          AND a.paper_id = paper_assignments.paper_id
          AND a.status = 'SUBMITTED'
    ));

-- Parent notes (published separately from grading, append-only)
CREATE POLICY parent_notes_family_read ON imo_private.parent_notes FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = parent_notes.family_id));
CREATE POLICY parent_notes_family_create ON imo_private.parent_notes FOR INSERT TO imo_app
    WITH CHECK (author_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.attempts a
            JOIN imo_private.families f ON f.id = a.family_id
            WHERE a.id = parent_notes.attempt_id
              AND a.family_id = parent_notes.family_id
              AND a.learner_id = parent_notes.learner_id
              AND a.status IN ('SUBMITTED', 'REVIEWED')
        ));

-- Retry items
CREATE POLICY retry_items_family_read ON imo_private.retry_items FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_items.family_id));
CREATE POLICY retry_items_family_create ON imo_private.retry_items FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.learners l
        JOIN imo_private.families f ON f.id = l.family_id
        WHERE l.id = retry_items.learner_id AND l.family_id = retry_items.family_id
    ));
CREATE POLICY retry_items_family_edit ON imo_private.retry_items FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_items.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_items.family_id));

-- Retry sources come from the learner's own submitted attempts
CREATE POLICY retry_sources_family_read ON imo_private.retry_sources FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_sources.family_id));
CREATE POLICY retry_sources_family_create ON imo_private.retry_sources FOR INSERT TO imo_app
    WITH CHECK ((assigned_by_account_id IS NULL
            OR assigned_by_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid))
        AND EXISTS (
            SELECT 1 FROM imo_private.retry_items r
            JOIN imo_private.attempts a ON a.learner_id = r.learner_id AND a.family_id = r.family_id
            JOIN imo_private.families f ON f.id = a.family_id
            WHERE r.id = retry_sources.retry_item_id
              AND r.family_id = retry_sources.family_id
              AND a.id = retry_sources.attempt_id
              AND a.status IN ('SUBMITTED', 'REVIEWED')
        ));
CREATE POLICY retry_sources_family_edit ON imo_private.retry_sources FOR UPDATE TO imo_app
    USING (kind = 'MANUAL'
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_sources.family_id))
    WITH CHECK (kind = 'MANUAL'
        AND assigned_by_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_sources.family_id));
CREATE POLICY retry_sources_family_remove ON imo_private.retry_sources FOR DELETE TO imo_app
    USING (kind = 'AUTOMATIC'
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_sources.family_id));

-- Retry sessions, their items and responses
CREATE POLICY retry_sessions_family_read ON imo_private.retry_sessions FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_sessions.family_id));
CREATE POLICY retry_sessions_family_create ON imo_private.retry_sessions FOR INSERT TO imo_app
    WITH CHECK (created_by_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.learners l
            JOIN imo_private.families f ON f.id = l.family_id
            WHERE l.id = retry_sessions.learner_id AND l.family_id = retry_sessions.family_id
        ));

CREATE POLICY retry_session_items_family_read ON imo_private.retry_session_items FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_session_items.family_id));
CREATE POLICY retry_session_items_family_create ON imo_private.retry_session_items FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.retry_sessions s
        JOIN imo_private.retry_items r ON r.learner_id = s.learner_id AND r.family_id = s.family_id
        JOIN imo_private.families f ON f.id = s.family_id
        WHERE s.id = retry_session_items.session_id
          AND s.family_id = retry_session_items.family_id
          AND r.id = retry_session_items.retry_item_id
          AND r.question_version_id = retry_session_items.question_version_id
    ));
CREATE POLICY retry_session_items_family_edit ON imo_private.retry_session_items FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_session_items.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_session_items.family_id));

CREATE POLICY retry_responses_family_read ON imo_private.retry_responses FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = retry_responses.family_id));
CREATE POLICY retry_responses_family_create ON imo_private.retry_responses FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.retry_session_items i
        JOIN imo_private.families f ON f.id = i.family_id
        WHERE i.session_id = retry_responses.session_id
          AND i.retry_item_id = retry_responses.retry_item_id
          AND i.family_id = retry_responses.family_id
          AND i.question_version_id = retry_responses.question_version_id
    ));

-- Worker privileges: the scheduled Mock Exam expiry uses the shared finalizer, which fulfills
-- the paper assignment and queues retry items for the deadline-submitted attempt.
GRANT SELECT ON imo_private.paper_assignments TO imo_worker;
GRANT UPDATE (fulfilled_at, fulfilled_attempt_id) ON imo_private.paper_assignments TO imo_worker;
GRANT SELECT, INSERT ON imo_private.retry_items TO imo_worker;
GRANT UPDATE (status, cycle, manual_priority, entered_at, due_at, correct_streak, streak_day,
    coached_day, updated_at)
    ON imo_private.retry_items TO imo_worker;
GRANT SELECT, INSERT ON imo_private.retry_sources TO imo_worker;

CREATE POLICY paper_assignments_worker_read ON imo_private.paper_assignments FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.learner_id = paper_assignments.learner_id
          AND a.family_id = paper_assignments.family_id
          AND a.paper_id = paper_assignments.paper_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));
CREATE POLICY paper_assignments_worker_fulfill ON imo_private.paper_assignments FOR UPDATE TO imo_worker
    USING (fulfilled_at IS NULL)
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = paper_assignments.fulfilled_attempt_id
          AND a.learner_id = paper_assignments.learner_id
          AND a.family_id = paper_assignments.family_id
          AND a.paper_id = paper_assignments.paper_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));

CREATE POLICY retry_items_worker_read ON imo_private.retry_items FOR SELECT TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.paper_questions pq ON pq.paper_version_id = a.paper_version_id
        WHERE a.learner_id = retry_items.learner_id
          AND a.family_id = retry_items.family_id
          AND pq.question_version_id = retry_items.question_version_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));
CREATE POLICY retry_items_worker_create ON imo_private.retry_items FOR INSERT TO imo_worker
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.paper_questions pq ON pq.paper_version_id = a.paper_version_id
        WHERE a.learner_id = retry_items.learner_id
          AND a.family_id = retry_items.family_id
          AND pq.question_version_id = retry_items.question_version_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));
CREATE POLICY retry_items_worker_edit ON imo_private.retry_items FOR UPDATE TO imo_worker
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.paper_questions pq ON pq.paper_version_id = a.paper_version_id
        WHERE a.learner_id = retry_items.learner_id
          AND a.family_id = retry_items.family_id
          AND pq.question_version_id = retry_items.question_version_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ))
    WITH CHECK (status = 'ACTIVE');

CREATE POLICY retry_sources_worker_read ON imo_private.retry_sources FOR SELECT TO imo_worker
    USING (kind = 'AUTOMATIC' AND EXISTS (
        SELECT 1 FROM imo_private.attempts a
        WHERE a.id = retry_sources.attempt_id
          AND a.family_id = retry_sources.family_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));
CREATE POLICY retry_sources_worker_create ON imo_private.retry_sources FOR INSERT TO imo_worker
    WITH CHECK (kind = 'AUTOMATIC' AND EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.retry_items r ON r.learner_id = a.learner_id AND r.family_id = a.family_id
        WHERE a.id = retry_sources.attempt_id
          AND a.family_id = retry_sources.family_id
          AND r.id = retry_sources.retry_item_id
          AND a.mode = 'MOCK'
          AND a.status = 'SUBMITTED'
          AND a.submission_reason = 'DEADLINE'
    ));

-- Retry solution read: the runtime role cannot read question solutions directly. Release one
-- only for a session question of the caller's current family after an incorrect retry response.
CREATE FUNCTION imo_private.retry_session_solution(target_session_id uuid, target_question_id uuid)
RETURNS TABLE (eligible boolean, solution jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT i.last_incorrect_at IS NOT NULL AS eligible,
           CASE WHEN i.last_incorrect_at IS NOT NULL THEN q.solution END AS solution
    FROM imo_private.retry_session_items i
    JOIN imo_private.retry_sessions s ON s.id = i.session_id AND s.family_id = i.family_id
    JOIN imo_private.families f ON f.id = s.family_id AND f.closed_at IS NULL
    JOIN imo_private.memberships m ON m.family_id = f.id AND m.ended_at IS NULL
    JOIN imo_private.question_versions q ON q.id = i.question_version_id
    WHERE i.session_id = target_session_id
      AND i.question_version_id = target_question_id
      AND m.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION imo_private.retry_session_solution(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.retry_session_solution(uuid, uuid) TO imo_app;

COMMIT;
