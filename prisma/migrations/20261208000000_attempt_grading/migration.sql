BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."system_verdict" AS ENUM ('CORRECT', 'INCORRECT', 'BLANK', 'INVALID');

-- CreateTable
CREATE TABLE "imo_private"."system_grades" (
    "attempt_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "verdict" "imo_private"."system_verdict" NOT NULL,
    "points" DECIMAL(12,2) NOT NULL,
    "max_points" DECIMAL(12,2) NOT NULL,
    "graded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_grades_pkey" PRIMARY KEY ("attempt_id","question_version_id")
);

-- CreateIndex
CREATE INDEX "system_grades_family_id_idx" ON "imo_private"."system_grades"("family_id");

-- CreateIndex
CREATE INDEX "system_grades_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."system_grades"("attempt_id", "family_id", "paper_version_id");

-- CreateIndex
CREATE INDEX "system_grades_paper_version_id_question_version_id_idx" ON "imo_private"."system_grades"("paper_version_id", "question_version_id");

-- AddForeignKey
ALTER TABLE "imo_private"."system_grades" ADD CONSTRAINT "system_grades_attempt_id_family_id_paper_version_id_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."system_grades" ADD CONSTRAINT "system_grades_paper_version_id_question_version_id_fkey" FOREIGN KEY ("paper_version_id", "question_version_id") REFERENCES "imo_private"."paper_questions"("paper_version_id", "question_version_id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE imo_private.system_grades ADD CONSTRAINT system_grades_valid_outcome
    CHECK (max_points > 0
        AND ((verdict = 'CORRECT' AND points = max_points)
            OR (verdict <> 'CORRECT' AND points = 0)));

ALTER TABLE imo_private.system_grades ENABLE ROW LEVEL SECURITY;

GRANT SELECT (answer)
    ON imo_private.question_versions TO imo_app;

GRANT UPDATE (status, submitted_at, submission_reason, system_points, effective_points, max_points)
    ON imo_private.attempts TO imo_app;

GRANT SELECT, INSERT ON imo_private.system_grades TO imo_app;

DROP POLICY attempts_family_edit ON imo_private.attempts;
CREATE POLICY attempts_family_edit ON imo_private.attempts FOR UPDATE TO imo_app
    USING (status = 'IN_PROGRESS'
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id))
    WITH CHECK (status IN ('IN_PROGRESS', 'SUBMITTED')
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = attempts.family_id));

CREATE POLICY system_grades_family_read ON imo_private.system_grades FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = system_grades.family_id));

CREATE POLICY system_grades_family_create ON imo_private.system_grades FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = system_grades.attempt_id
          AND a.family_id = system_grades.family_id
          AND a.status = 'SUBMITTED'
    ));

COMMIT;
