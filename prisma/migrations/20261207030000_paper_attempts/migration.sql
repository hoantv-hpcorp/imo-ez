BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."attempt_mode" AS ENUM ('PRACTICE', 'MOCK');

-- CreateEnum
CREATE TYPE "imo_private"."attempt_status" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'REVIEWED');

-- CreateEnum
CREATE TYPE "imo_private"."submission_reason" AS ENUM ('MANUAL', 'DEADLINE');

-- CreateTable
CREATE TABLE "imo_private"."learner_settings" (
    "learner_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "vi_enabled" BOOLEAN NOT NULL DEFAULT true,
    "practice_hints_enabled" BOOLEAN NOT NULL DEFAULT true,
    "ai_language" TEXT NOT NULL DEFAULT 'VI',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "learner_settings_pkey" PRIMARY KEY ("learner_id")
);

-- CreateTable
CREATE TABLE "imo_private"."attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "family_id" UUID NOT NULL,
    "learner_id" UUID NOT NULL,
    "paper_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "mode" "imo_private"."attempt_mode" NOT NULL,
    "status" "imo_private"."attempt_status" NOT NULL DEFAULT 'IN_PROGRESS',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "show_elapsed" BOOLEAN NOT NULL DEFAULT false,
    "vi_enabled" BOOLEAN NOT NULL DEFAULT true,
    "practice_hints_enabled" BOOLEAN NOT NULL DEFAULT true,
    "current_question_id" UUID,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadline_at" TIMESTAMPTZ(6),
    "active_duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMPTZ(6),
    "submission_reason" "imo_private"."submission_reason",
    "system_points" DECIMAL(12,2),
    "effective_points" DECIMAL(12,2),
    "max_points" DECIMAL(12,2),

    CONSTRAINT "attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."attempt_answers" (
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "option_id" TEXT,
    "text_answer" TEXT,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attempt_answers_pkey" PRIMARY KEY ("attempt_id","question_version_id")
);

-- CreateIndex
CREATE INDEX "learner_settings_family_id_idx" ON "imo_private"."learner_settings"("family_id");

-- CreateIndex
CREATE UNIQUE INDEX "learner_settings_learner_id_family_id_key" ON "imo_private"."learner_settings"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "attempts_family_id_idx" ON "imo_private"."attempts"("family_id");

-- CreateIndex
CREATE INDEX "attempts_learner_id_started_at_idx" ON "imo_private"."attempts"("learner_id", "started_at");

-- CreateIndex
CREATE INDEX "attempts_paper_id_paper_version_id_idx" ON "imo_private"."attempts"("paper_id", "paper_version_id");

-- CreateIndex
CREATE INDEX "attempts_paper_version_id_current_question_id_idx" ON "imo_private"."attempts"("paper_version_id", "current_question_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_id_family_id_paper_version_id_key" ON "imo_private"."attempts"("id", "family_id", "paper_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_learner_id_paper_id_attempt_number_key" ON "imo_private"."attempts"("learner_id", "paper_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_one_in_progress_key" ON "imo_private"."attempts"("learner_id", "paper_id") WHERE ("status" = 'IN_PROGRESS');

-- CreateIndex
CREATE INDEX "attempt_answers_family_id_idx" ON "imo_private"."attempt_answers"("family_id");

-- CreateIndex
CREATE INDEX "attempt_answers_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."attempt_answers"("attempt_id", "family_id", "paper_version_id");

-- CreateIndex
CREATE INDEX "attempt_answers_paper_version_id_question_version_id_idx" ON "imo_private"."attempt_answers"("paper_version_id", "question_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "learners_id_family_id_key" ON "imo_private"."learners"("id", "family_id");

-- AddForeignKey
ALTER TABLE "imo_private"."learner_settings" ADD CONSTRAINT "learner_settings_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."learner_settings" ADD CONSTRAINT "learner_settings_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "imo_private"."papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_paper_id_paper_version_id_fkey" FOREIGN KEY ("paper_id", "paper_version_id") REFERENCES "imo_private"."paper_versions"("paper_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempts" ADD CONSTRAINT "attempts_paper_version_id_current_question_id_fkey" FOREIGN KEY ("paper_version_id", "current_question_id") REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "imo_private"."attempt_answers" ADD CONSTRAINT "attempt_answers_attempt_id_family_id_paper_version_id_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."attempt_answers" ADD CONSTRAINT "attempt_answers_paper_version_id_question_version_id_fkey" FOREIGN KEY ("paper_version_id", "question_version_id") REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE imo_private.learner_settings ADD CONSTRAINT learner_settings_valid_ai_language
    CHECK (ai_language IN ('VI', 'EN', 'BILINGUAL'));

ALTER TABLE imo_private.attempts ADD CONSTRAINT attempts_valid_lifecycle
    CHECK (attempt_number > 0
        AND revision >= 1
        AND active_duration_seconds >= 0
        AND (mode = 'MOCK') = (deadline_at IS NOT NULL)
        AND (deadline_at IS NULL OR deadline_at > started_at)
        AND NOT (mode = 'MOCK' AND show_elapsed)
        AND (status = 'IN_PROGRESS') = (
            submitted_at IS NULL
            AND submission_reason IS NULL
            AND system_points IS NULL
            AND effective_points IS NULL
            AND max_points IS NULL
        )
        AND (status = 'IN_PROGRESS' OR (
            submitted_at IS NOT NULL
            AND submission_reason IS NOT NULL
            AND system_points IS NOT NULL
            AND effective_points IS NOT NULL
            AND max_points IS NOT NULL
            AND system_points >= 0
            AND effective_points >= 0
            AND max_points > 0
            AND system_points <= max_points
            AND effective_points <= max_points
        )));

ALTER TABLE imo_private.attempt_answers ADD CONSTRAINT attempt_answers_valid_response
    CHECK (NOT (option_id IS NOT NULL AND text_answer IS NOT NULL)
        AND (option_id IS NULL OR char_length(btrim(option_id)) BETWEEN 1 AND 32)
        AND (text_answer IS NULL OR char_length(text_answer) <= 200));

ALTER TABLE imo_private.learner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.attempt_answers ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON imo_private.competitions, imo_private.papers, imo_private.paper_versions,
    imo_private.paper_questions, imo_private.media_assets, imo_private.question_media TO imo_app;
GRANT SELECT (id, paper_id, source_id, fingerprint, type, points, topic, content)
    ON imo_private.question_versions TO imo_app;

GRANT SELECT, INSERT ON imo_private.learner_settings TO imo_app;
GRANT UPDATE (vi_enabled, practice_hints_enabled, ai_language, updated_at)
    ON imo_private.learner_settings TO imo_app;

GRANT SELECT, INSERT ON imo_private.attempts TO imo_app;
GRANT UPDATE (revision, current_question_id, active_duration_seconds)
    ON imo_private.attempts TO imo_app;

GRANT SELECT, INSERT ON imo_private.attempt_answers TO imo_app;
GRANT UPDATE (option_id, text_answer, flagged, updated_at)
    ON imo_private.attempt_answers TO imo_app;

CREATE POLICY learner_settings_family_read ON imo_private.learner_settings FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learner_settings.family_id));
CREATE POLICY learner_settings_family_create ON imo_private.learner_settings FOR INSERT TO imo_app
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learner_settings.family_id));
CREATE POLICY learner_settings_family_edit ON imo_private.learner_settings FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learner_settings.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = learner_settings.family_id));

CREATE POLICY attempts_family_read ON imo_private.attempts FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id));
CREATE POLICY attempts_family_create ON imo_private.attempts FOR INSERT TO imo_app
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id));
CREATE POLICY attempts_family_edit ON imo_private.attempts FOR UPDATE TO imo_app
    USING (status = 'IN_PROGRESS'
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id))
    WITH CHECK (status = 'IN_PROGRESS'
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id));

CREATE POLICY attempt_answers_family_read ON imo_private.attempt_answers FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempt_answers.family_id));
CREATE POLICY attempt_answers_family_create ON imo_private.attempt_answers FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_answers.attempt_id
          AND a.family_id = attempt_answers.family_id
          AND a.status = 'IN_PROGRESS'
    ));
CREATE POLICY attempt_answers_family_edit ON imo_private.attempt_answers FOR UPDATE TO imo_app
    USING (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_answers.attempt_id
          AND a.family_id = attempt_answers.family_id
          AND a.status = 'IN_PROGRESS'
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = attempt_answers.attempt_id
          AND a.family_id = attempt_answers.family_id
          AND a.status = 'IN_PROGRESS'
    ));

COMMIT;
