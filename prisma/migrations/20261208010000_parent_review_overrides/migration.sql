BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."override_verdict" AS ENUM ('CORRECT', 'INCORRECT');

-- AlterTable
ALTER TABLE "imo_private"."attempts"
    ADD COLUMN "review_revision" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
    ADD COLUMN "reviewed_by_account_id" UUID;

-- CreateTable
CREATE TABLE "imo_private"."review_revisions" (
    "attempt_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "actor_account_id" UUID NOT NULL,
    "effective_points" DECIMAL(12,2) NOT NULL,
    "override_count" INTEGER NOT NULL,
    "overrides" JSONB NOT NULL,
    "committed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_revisions_pkey" PRIMARY KEY ("attempt_id","revision")
);

-- CreateTable
CREATE TABLE "imo_private"."grade_overrides" (
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "review_revision" INTEGER NOT NULL,
    "verdict" "imo_private"."override_verdict" NOT NULL,
    "points" DECIMAL(12,2) NOT NULL,
    "max_points" DECIMAL(12,2) NOT NULL,
    "reason" TEXT,
    "actor_account_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grade_overrides_pkey" PRIMARY KEY ("attempt_id","question_version_id")
);

-- CreateTable
CREATE TABLE "imo_private"."accepted_answers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "raw_text" TEXT NOT NULL,
    "normalized_text" TEXT NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removed_at" TIMESTAMPTZ(6),

    CONSTRAINT "accepted_answers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attempts_reviewed_by_account_id_idx" ON "imo_private"."attempts"("reviewed_by_account_id");

-- CreateIndex
CREATE INDEX "review_revisions_family_id_idx" ON "imo_private"."review_revisions"("family_id");

-- CreateIndex
CREATE INDEX "review_revisions_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."review_revisions"("attempt_id", "family_id", "paper_version_id");

-- CreateIndex
CREATE INDEX "review_revisions_actor_account_id_idx" ON "imo_private"."review_revisions"("actor_account_id");

-- CreateIndex
CREATE INDEX "grade_overrides_family_id_idx" ON "imo_private"."grade_overrides"("family_id");

-- CreateIndex
CREATE INDEX "grade_overrides_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."grade_overrides"("attempt_id", "family_id", "paper_version_id");

-- CreateIndex
CREATE INDEX "grade_overrides_paper_version_id_question_version_id_idx" ON "imo_private"."grade_overrides"("paper_version_id", "question_version_id");

-- CreateIndex
CREATE INDEX "grade_overrides_actor_account_id_idx" ON "imo_private"."grade_overrides"("actor_account_id");

-- CreateIndex
CREATE INDEX "accepted_answers_family_id_question_version_id_idx" ON "imo_private"."accepted_answers"("family_id", "question_version_id");

-- CreateIndex
CREATE INDEX "accepted_answers_question_version_id_idx" ON "imo_private"."accepted_answers"("question_version_id");

-- CreateIndex
CREATE INDEX "accepted_answers_created_by_account_id_idx" ON "imo_private"."accepted_answers"("created_by_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "accepted_answers_active_unique_key" ON "imo_private"."accepted_answers"("family_id", "question_version_id", "normalized_text") WHERE ("removed_at" IS NULL);

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_reviewed_by_account_id_fkey" FOREIGN KEY ("reviewed_by_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."review_revisions" ADD CONSTRAINT "review_revisions_attempt_id_family_id_paper_version_id_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."review_revisions" ADD CONSTRAINT "review_revisions_actor_account_id_fkey" FOREIGN KEY ("actor_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."grade_overrides" ADD CONSTRAINT "grade_overrides_attempt_id_family_id_paper_version_id_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."grade_overrides" ADD CONSTRAINT "grade_overrides_paper_version_id_question_version_id_fkey" FOREIGN KEY ("paper_version_id", "question_version_id") REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."grade_overrides" ADD CONSTRAINT "grade_overrides_actor_account_id_fkey" FOREIGN KEY ("actor_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."accepted_answers" ADD CONSTRAINT "accepted_answers_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."accepted_answers" ADD CONSTRAINT "accepted_answers_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."accepted_answers" ADD CONSTRAINT "accepted_answers_created_by_account_id_fkey" FOREIGN KEY ("created_by_account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Constraints
ALTER TABLE imo_private.attempts ADD CONSTRAINT attempts_valid_review_state
    CHECK (review_revision >= 0
        AND ((status = 'REVIEWED' AND review_revision >= 1 AND reviewed_at IS NOT NULL AND reviewed_by_account_id IS NOT NULL)
            OR (status <> 'REVIEWED' AND review_revision = 0 AND reviewed_at IS NULL AND reviewed_by_account_id IS NULL)));

ALTER TABLE imo_private.review_revisions ADD CONSTRAINT review_revisions_valid_state
    CHECK (revision >= 1
        AND effective_points >= 0
        AND override_count >= 0);

ALTER TABLE imo_private.grade_overrides ADD CONSTRAINT grade_overrides_valid_outcome
    CHECK (review_revision >= 1
        AND max_points > 0
        AND ((verdict = 'CORRECT' AND points = max_points)
            OR (verdict = 'INCORRECT' AND points = 0))
        AND (reason IS NULL OR (char_length(btrim(reason)) BETWEEN 1 AND 240)));

ALTER TABLE imo_private.accepted_answers ADD CONSTRAINT accepted_answers_valid_text
    CHECK (char_length(btrim(raw_text)) BETWEEN 1 AND 200
        AND char_length(normalized_text) >= 1);

-- Row Level Security
ALTER TABLE imo_private.review_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.grade_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.accepted_answers ENABLE ROW LEVEL SECURITY;

-- Runtime privileges
GRANT UPDATE (review_revision, reviewed_at, reviewed_by_account_id)
    ON imo_private.attempts TO imo_app;

GRANT SELECT, INSERT ON imo_private.review_revisions TO imo_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON imo_private.grade_overrides TO imo_app;
GRANT SELECT, INSERT ON imo_private.accepted_answers TO imo_app;
GRANT UPDATE (removed_at) ON imo_private.accepted_answers TO imo_app;

-- Update attempts edit policy so submitted/reviewed attempts can publish review updates
DROP POLICY attempts_family_edit ON imo_private.attempts;
CREATE POLICY attempts_family_edit ON imo_private.attempts FOR UPDATE TO imo_app
    USING (status IN ('IN_PROGRESS', 'SUBMITTED', 'REVIEWED')
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id))
    WITH CHECK (status IN ('IN_PROGRESS', 'SUBMITTED', 'REVIEWED')
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id));

-- Review revisions policies (append-only)
CREATE POLICY review_revisions_family_read ON imo_private.review_revisions FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = review_revisions.family_id));

CREATE POLICY review_revisions_family_create ON imo_private.review_revisions FOR INSERT TO imo_app
    WITH CHECK (actor_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.attempts a
            JOIN imo_private.families f ON f.id = a.family_id
            WHERE a.id = review_revisions.attempt_id
              AND a.family_id = review_revisions.family_id
              AND a.status = 'REVIEWED'
        ));

-- Grade overrides policies
CREATE POLICY grade_overrides_family_read ON imo_private.grade_overrides FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = grade_overrides.family_id));

CREATE POLICY grade_overrides_family_create ON imo_private.grade_overrides FOR INSERT TO imo_app
    WITH CHECK (actor_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.attempts a
            JOIN imo_private.families f ON f.id = a.family_id
            WHERE a.id = grade_overrides.attempt_id
              AND a.family_id = grade_overrides.family_id
              AND a.status IN ('SUBMITTED', 'REVIEWED')
        ));

CREATE POLICY grade_overrides_family_edit ON imo_private.grade_overrides FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = grade_overrides.attempt_id
          AND a.family_id = grade_overrides.family_id
          AND a.status IN ('SUBMITTED', 'REVIEWED')
    ))
    WITH CHECK (actor_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.attempts a
            JOIN imo_private.families f ON f.id = a.family_id
            WHERE a.id = grade_overrides.attempt_id
              AND a.family_id = grade_overrides.family_id
              AND a.status IN ('SUBMITTED', 'REVIEWED')
        ));

CREATE POLICY grade_overrides_family_delete ON imo_private.grade_overrides FOR DELETE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = grade_overrides.attempt_id
          AND a.family_id = grade_overrides.family_id
          AND a.status IN ('SUBMITTED', 'REVIEWED')
    ));

-- Accepted answers policies (family read for prospective grading; admin-only write)
CREATE POLICY accepted_answers_family_read ON imo_private.accepted_answers FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = accepted_answers.family_id));

CREATE POLICY accepted_answers_admin_create ON imo_private.accepted_answers FOR INSERT TO imo_app
    WITH CHECK (created_by_account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (
            SELECT 1 FROM imo_private.memberships m
            JOIN imo_private.families f ON f.id = m.family_id
            WHERE m.family_id = accepted_answers.family_id
              AND m.role = 'ADMIN'
              AND f.closed_at IS NULL
        ));

CREATE POLICY accepted_answers_admin_remove ON imo_private.accepted_answers FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.memberships m
        JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = accepted_answers.family_id
          AND m.role = 'ADMIN'
          AND f.closed_at IS NULL
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.memberships m
        JOIN imo_private.families f ON f.id = m.family_id
        WHERE m.family_id = accepted_answers.family_id
          AND m.role = 'ADMIN'
          AND f.closed_at IS NULL
    ));

-- Security-definer helper to read a family review actor's display label safely
CREATE FUNCTION imo_private.family_actor_label(target_account_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT a.display_label
    FROM imo_private.memberships own
    JOIN imo_private.families f ON f.id = own.family_id AND f.closed_at IS NULL
    JOIN imo_private.memberships m ON m.family_id = f.id AND m.account_id = target_account_id
    JOIN imo_private.accounts a ON a.id = m.account_id
    WHERE own.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
      AND own.ended_at IS NULL
    ORDER BY m.started_at DESC
    LIMIT 1
$$;

REVOKE ALL ON FUNCTION imo_private.family_actor_label(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.family_actor_label(uuid) TO imo_app;

COMMIT;
