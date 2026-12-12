BEGIN;

-- R3 explicit VI reveals, counted once per learner, question version and study date (OQ-09).

-- CreateTable
CREATE TABLE "imo_private"."translation_views" (
    "learner_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "study_date" DATE NOT NULL,
    "family_id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "paper_version_id" UUID NOT NULL,
    "request_key" TEXT NOT NULL,
    "viewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "translation_views_pkey" PRIMARY KEY ("learner_id","question_version_id","study_date")
);

-- CreateIndex
CREATE INDEX "translation_views_family_id_idx" ON "imo_private"."translation_views"("family_id");
CREATE INDEX "translation_views_attempt_id_family_id_paper_version_id_idx" ON "imo_private"."translation_views"("attempt_id", "family_id", "paper_version_id");
CREATE INDEX "translation_views_question_version_id_idx" ON "imo_private"."translation_views"("question_version_id");

-- AddForeignKey. History deletion and profile deletion remove reveals with their attempt.
ALTER TABLE "imo_private"."translation_views" ADD CONSTRAINT "translation_views_attempt_id_family_id_paper_version_id_fkey" FOREIGN KEY ("attempt_id", "family_id", "paper_version_id") REFERENCES "imo_private"."attempts"("id", "family_id", "paper_version_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "imo_private"."translation_views" ADD CONSTRAINT "translation_views_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE imo_private.translation_views ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON imo_private.translation_views TO imo_app;

CREATE POLICY translation_views_family_read ON imo_private.translation_views FOR SELECT TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = translation_views.family_id));

CREATE POLICY translation_views_family_create ON imo_private.translation_views FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.attempts a
        JOIN imo_private.families f ON f.id = a.family_id
        WHERE a.id = translation_views.attempt_id
          AND a.family_id = translation_views.family_id
          AND a.learner_id = translation_views.learner_id
          AND a.status = 'IN_PROGRESS'
    ));

COMMIT;
