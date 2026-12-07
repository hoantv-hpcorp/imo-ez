BEGIN;

-- CreateEnum
CREATE TYPE "imo_private"."question_type" AS ENUM ('CHOICE', 'TEXT');

-- CreateTable
CREATE TABLE "imo_private"."competitions" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rounds" JSONB NOT NULL,

    CONSTRAINT "competitions_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "imo_private"."papers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "competition_code" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "current_version_id" UUID,

    CONSTRAINT "papers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."paper_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "paper_id" UUID NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "grade" SMALLINT NOT NULL,
    "year" SMALLINT NOT NULL,
    "round" TEXT,
    "title" TEXT,
    "number" INTEGER,
    "duration_minutes" INTEGER,
    "source_file" TEXT NOT NULL,
    "source_digest" CHAR(64) NOT NULL,
    "sections" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "paper_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."paper_questions" (
    "paper_version_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "section" TEXT NOT NULL,

    CONSTRAINT "paper_questions_pkey" PRIMARY KEY ("paper_version_id","position")
);

-- CreateTable
CREATE TABLE "imo_private"."question_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "paper_id" UUID NOT NULL,
    "source_id" TEXT NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "type" "imo_private"."question_type" NOT NULL,
    "points" DECIMAL(12,2) NOT NULL,
    "topic" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "answer" TEXT NOT NULL,
    "solution" JSONB,

    CONSTRAINT "question_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."media_assets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "sha256" CHAR(64) NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."question_media" (
    "question_version_id" UUID NOT NULL,
    "purpose" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "asset_id" UUID NOT NULL,
    "alt_text" TEXT,
    "essential" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "question_media_pkey" PRIMARY KEY ("question_version_id","purpose","position")
);

-- CreateTable
CREATE TABLE "imo_private"."content_import_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_id" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_import_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "papers_competition_code_source_id_key" ON "imo_private"."papers"("competition_code", "source_id");

-- CreateIndex
CREATE INDEX "paper_versions_grade_year_idx" ON "imo_private"."paper_versions"("grade", "year");

-- CreateIndex
CREATE UNIQUE INDEX "paper_versions_paper_id_id_key" ON "imo_private"."paper_versions"("paper_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_versions_paper_id_fingerprint_key" ON "imo_private"."paper_versions"("paper_id", "fingerprint");

-- CreateIndex
CREATE INDEX "paper_questions_question_version_id_idx" ON "imo_private"."paper_questions"("question_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "paper_questions_paper_version_id_question_version_id_key" ON "imo_private"."paper_questions"("paper_version_id", "question_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "question_versions_paper_id_source_id_fingerprint_key" ON "imo_private"."question_versions"("paper_id", "source_id", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_sha256_key" ON "imo_private"."media_assets"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "imo_private"."media_assets"("storage_key");

-- CreateIndex
CREATE INDEX "question_media_asset_id_idx" ON "imo_private"."question_media"("asset_id");

-- CreateIndex
CREATE INDEX "content_import_events_occurred_at_idx" ON "imo_private"."content_import_events"("occurred_at");

-- AddForeignKey
ALTER TABLE "imo_private"."papers" ADD CONSTRAINT "papers_competition_code_fkey" FOREIGN KEY ("competition_code") REFERENCES "imo_private"."competitions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."papers" ADD CONSTRAINT "papers_id_current_version_id_fkey" FOREIGN KEY ("id", "current_version_id") REFERENCES "imo_private"."paper_versions"("paper_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_versions" ADD CONSTRAINT "paper_versions_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "imo_private"."papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_questions" ADD CONSTRAINT "paper_questions_paper_version_id_fkey" FOREIGN KEY ("paper_version_id") REFERENCES "imo_private"."paper_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."paper_questions" ADD CONSTRAINT "paper_questions_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."question_versions" ADD CONSTRAINT "question_versions_paper_id_fkey" FOREIGN KEY ("paper_id") REFERENCES "imo_private"."papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."question_media" ADD CONSTRAINT "question_media_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."question_media" ADD CONSTRAINT "question_media_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "imo_private"."media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE imo_private.paper_versions ADD CONSTRAINT paper_versions_valid_metadata
    CHECK (grade BETWEEN 1 AND 12 AND year BETWEEN 1900 AND 9999
        AND (number IS NOT NULL OR nullif(btrim(title), '') IS NOT NULL)
        AND (number IS NULL OR number > 0)
        AND (duration_minutes IS NULL OR duration_minutes > 0));
ALTER TABLE imo_private.paper_questions ADD CONSTRAINT paper_questions_valid_position CHECK (position > 0);
ALTER TABLE imo_private.question_versions ADD CONSTRAINT question_versions_valid_grading
    CHECK (points > 0 AND nullif(btrim(answer), '') IS NOT NULL);
ALTER TABLE imo_private.media_assets ADD CONSTRAINT media_assets_valid_size
    CHECK (byte_size > 0 AND (width IS NULL OR width > 0) AND (height IS NULL OR height > 0));
ALTER TABLE imo_private.question_media ADD CONSTRAINT question_media_valid_position CHECK (position > 0);
ALTER TABLE imo_private.content_import_events ADD CONSTRAINT content_import_events_valid_outcome
    CHECK (outcome IN ('published', 'unchanged', 'rejected', 'failed'));

INSERT INTO imo_private.competitions (code, name, rounds)
VALUES ('TIMO', 'Thailand International Mathematical Olympiad', '["PRELIMINARY", "HEAT"]'::jsonb);

GRANT USAGE ON SCHEMA imo_private TO imo_importer;
GRANT SELECT ON imo_private.competitions TO imo_importer;
GRANT SELECT, INSERT ON imo_private.papers, imo_private.paper_versions,
    imo_private.paper_questions, imo_private.question_versions, imo_private.media_assets,
    imo_private.question_media TO imo_importer;
GRANT UPDATE (current_version_id) ON imo_private.papers TO imo_importer;
GRANT INSERT ON imo_private.content_import_events TO imo_importer;

COMMIT;
