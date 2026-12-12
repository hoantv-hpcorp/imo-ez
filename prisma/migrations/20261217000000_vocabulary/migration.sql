BEGIN;

-- R2 Vocabulary: reviewed decks published by the importer and card markings kept per learner.

-- CreateEnum
CREATE TYPE "imo_private"."vocabulary_state" AS ENUM ('REMEMBERED', 'NEEDS_PRACTICE');

-- CreateTable
CREATE TABLE "imo_private"."vocabulary_decks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "position" SMALLINT NOT NULL,
    "emoji" TEXT NOT NULL,
    "title_vi" TEXT NOT NULL,
    "title_en" TEXT NOT NULL,
    "source_digest" CHAR(64) NOT NULL,
    "reviewed_by" TEXT NOT NULL,
    "reviewed_at" DATE NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vocabulary_decks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."vocabulary_cards" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "deck_id" UUID NOT NULL,
    "source_id" TEXT NOT NULL,
    "position" SMALLINT NOT NULL,
    "term" TEXT NOT NULL,
    "pronunciation" TEXT NOT NULL,
    "meaning_vi" TEXT NOT NULL,
    "example_en" TEXT NOT NULL,
    "example_vi" TEXT NOT NULL,
    "audio_asset_id" UUID,
    "retired_at" TIMESTAMPTZ(6),

    CONSTRAINT "vocabulary_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."vocabulary_progress" (
    "learner_id" UUID NOT NULL,
    "card_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "state" "imo_private"."vocabulary_state" NOT NULL,
    "marked_at" TIMESTAMPTZ(6) NOT NULL,
    "first_remembered_at" TIMESTAMPTZ(6),

    CONSTRAINT "vocabulary_progress_pkey" PRIMARY KEY ("learner_id","card_id")
);

-- CreateTable
CREATE TABLE "imo_private"."vocabulary_study_days" (
    "learner_id" UUID NOT NULL,
    "study_date" DATE NOT NULL,
    "family_id" UUID NOT NULL,
    "first_marked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vocabulary_study_days_pkey" PRIMARY KEY ("learner_id","study_date")
);

-- CreateIndex
CREATE UNIQUE INDEX "vocabulary_decks_slug_key" ON "imo_private"."vocabulary_decks"("slug");

-- CreateIndex
CREATE INDEX "vocabulary_cards_audio_asset_id_idx" ON "imo_private"."vocabulary_cards"("audio_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "vocabulary_cards_deck_id_source_id_key" ON "imo_private"."vocabulary_cards"("deck_id", "source_id");

-- CreateIndex
CREATE INDEX "vocabulary_progress_learner_id_family_id_idx" ON "imo_private"."vocabulary_progress"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "vocabulary_progress_family_id_idx" ON "imo_private"."vocabulary_progress"("family_id");

-- CreateIndex
CREATE INDEX "vocabulary_progress_card_id_idx" ON "imo_private"."vocabulary_progress"("card_id");

-- CreateIndex
CREATE INDEX "vocabulary_study_days_learner_id_family_id_idx" ON "imo_private"."vocabulary_study_days"("learner_id", "family_id");

-- CreateIndex
CREATE INDEX "vocabulary_study_days_family_id_idx" ON "imo_private"."vocabulary_study_days"("family_id");

-- AddForeignKey
ALTER TABLE "imo_private"."vocabulary_cards" ADD CONSTRAINT "vocabulary_cards_deck_id_fkey" FOREIGN KEY ("deck_id") REFERENCES "imo_private"."vocabulary_decks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."vocabulary_cards" ADD CONSTRAINT "vocabulary_cards_audio_asset_id_fkey" FOREIGN KEY ("audio_asset_id") REFERENCES "imo_private"."media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."vocabulary_progress" ADD CONSTRAINT "vocabulary_progress_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."vocabulary_progress" ADD CONSTRAINT "vocabulary_progress_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "imo_private"."vocabulary_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."vocabulary_study_days" ADD CONSTRAINT "vocabulary_study_days_learner_id_family_id_fkey" FOREIGN KEY ("learner_id", "family_id") REFERENCES "imo_private"."learners"("id", "family_id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE imo_private.vocabulary_decks ADD CONSTRAINT vocabulary_decks_valid_position CHECK (position > 0);
ALTER TABLE imo_private.vocabulary_cards ADD CONSTRAINT vocabulary_cards_valid_position CHECK (position > 0);

-- Decks are shared content: the app reads them, and only the offline importer writes them.
GRANT SELECT ON imo_private.vocabulary_decks, imo_private.vocabulary_cards TO imo_app;
GRANT SELECT, INSERT, UPDATE ON imo_private.vocabulary_decks, imo_private.vocabulary_cards TO imo_importer;

ALTER TABLE imo_private.vocabulary_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.vocabulary_study_days ENABLE ROW LEVEL SECURITY;

-- History deletion keeps vocabulary. Profile deletion and the family purge remove it with the learner.
GRANT SELECT, INSERT ON imo_private.vocabulary_progress, imo_private.vocabulary_study_days TO imo_app;
GRANT UPDATE (state, marked_at, first_remembered_at) ON imo_private.vocabulary_progress TO imo_app;

CREATE POLICY vocabulary_progress_family ON imo_private.vocabulary_progress FOR ALL TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = vocabulary_progress.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = vocabulary_progress.family_id));
CREATE POLICY vocabulary_study_days_family ON imo_private.vocabulary_study_days FOR ALL TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = vocabulary_study_days.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = vocabulary_study_days.family_id));

COMMIT;
