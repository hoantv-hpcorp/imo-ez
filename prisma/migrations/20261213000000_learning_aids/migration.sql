BEGIN;

-- CreateTable
CREATE TABLE "imo_private"."ai_responses" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "question_version_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "sections" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."ai_cache_entries" (
    "question_version_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "response_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_cache_entries_pkey" PRIMARY KEY ("question_version_id","action","language")
);

-- CreateTable
CREATE TABLE "imo_private"."ai_generations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "question_version_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "quota_day" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "counts_quota" BOOLEAN NOT NULL DEFAULT true,
    "failure_code" TEXT,
    "response_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ai_generations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."aid_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "attempt_id" UUID,
    "retry_session_id" UUID,
    "question_version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aid_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imo_private"."ai_ratings" (
    "response_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "vote" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_ratings_pkey" PRIMARY KEY ("response_id","account_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_responses_question_version_id_action_language_version_key" ON "imo_private"."ai_responses"("question_version_id", "action", "language", "version");

-- CreateIndex
CREATE INDEX "ai_cache_entries_response_id_idx" ON "imo_private"."ai_cache_entries"("response_id");

-- CreateIndex
CREATE INDEX "ai_generations_account_id_quota_day_idx" ON "imo_private"."ai_generations"("account_id", "quota_day");

-- CreateIndex
CREATE INDEX "ai_generations_question_version_id_action_language_idx" ON "imo_private"."ai_generations"("question_version_id", "action", "language");

-- CreateIndex
CREATE INDEX "ai_generations_response_id_idx" ON "imo_private"."ai_generations"("response_id");

-- CreateIndex
CREATE INDEX "aid_requests_account_id_idx" ON "imo_private"."aid_requests"("account_id");

-- CreateIndex
CREATE INDEX "aid_requests_family_id_idx" ON "imo_private"."aid_requests"("family_id");

-- CreateIndex
CREATE INDEX "aid_requests_attempt_id_idx" ON "imo_private"."aid_requests"("attempt_id");

-- CreateIndex
CREATE INDEX "aid_requests_retry_session_id_idx" ON "imo_private"."aid_requests"("retry_session_id");

-- CreateIndex
CREATE INDEX "aid_requests_question_version_id_idx" ON "imo_private"."aid_requests"("question_version_id");

-- CreateIndex
CREATE INDEX "aid_requests_generation_id_idx" ON "imo_private"."aid_requests"("generation_id");

-- CreateIndex
CREATE INDEX "ai_ratings_account_id_idx" ON "imo_private"."ai_ratings"("account_id");

-- AddForeignKey
ALTER TABLE "imo_private"."ai_responses" ADD CONSTRAINT "ai_responses_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_cache_entries" ADD CONSTRAINT "ai_cache_entries_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_cache_entries" ADD CONSTRAINT "ai_cache_entries_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "imo_private"."ai_responses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_generations" ADD CONSTRAINT "ai_generations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_generations" ADD CONSTRAINT "ai_generations_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_generations" ADD CONSTRAINT "ai_generations_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "imo_private"."ai_responses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_family_id_fkey" FOREIGN KEY ("family_id") REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "imo_private"."attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_retry_session_id_fkey" FOREIGN KEY ("retry_session_id") REFERENCES "imo_private"."retry_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "imo_private"."question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."aid_requests" ADD CONSTRAINT "aid_requests_generation_id_fkey" FOREIGN KEY ("generation_id") REFERENCES "imo_private"."ai_generations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_ratings" ADD CONSTRAINT "ai_ratings_response_id_fkey" FOREIGN KEY ("response_id") REFERENCES "imo_private"."ai_responses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imo_private"."ai_ratings" ADD CONSTRAINT "ai_ratings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One in-flight generation per cache key
CREATE UNIQUE INDEX "ai_generations_pending_key" ON "imo_private"."ai_generations"("question_version_id", "action", "language") WHERE ("status" = 'PENDING');

-- Constraints
ALTER TABLE imo_private.ai_responses ADD CONSTRAINT ai_responses_valid_key
    CHECK (action IN ('EXPLAIN', 'SOLUTION') AND language IN ('VI', 'EN', 'BILINGUAL') AND version >= 1
        AND jsonb_typeof(sections) = 'array');
ALTER TABLE imo_private.ai_generations ADD CONSTRAINT ai_generations_valid_state
    CHECK (action IN ('EXPLAIN', 'SOLUTION') AND language IN ('VI', 'EN', 'BILINGUAL')
        AND status IN ('PENDING', 'COMPLETED', 'FAILED')
        AND (status = 'COMPLETED') = (response_id IS NOT NULL)
        AND (status = 'FAILED') = (failure_code IS NOT NULL));
ALTER TABLE imo_private.aid_requests ADD CONSTRAINT aid_requests_one_context
    CHECK (num_nonnulls(attempt_id, retry_session_id) = 1);
ALTER TABLE imo_private.ai_ratings ADD CONSTRAINT ai_ratings_valid_vote
    CHECK (vote IN ('UP', 'DOWN'));

-- Row Level Security. Saved AI content is shared across families by design (OQ-07), so the
-- server checks family access to the question before every read. Quota rows, requests and
-- ratings are written only by their own account.
ALTER TABLE imo_private.ai_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.ai_cache_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.ai_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.aid_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE imo_private.ai_ratings ENABLE ROW LEVEL SECURITY;

-- Runtime privileges
GRANT SELECT, INSERT ON imo_private.ai_responses TO imo_app;
GRANT SELECT, INSERT ON imo_private.ai_cache_entries TO imo_app;
GRANT UPDATE (response_id, updated_at) ON imo_private.ai_cache_entries TO imo_app;
GRANT SELECT, INSERT ON imo_private.ai_generations TO imo_app;
GRANT UPDATE (status, counts_quota, failure_code, response_id) ON imo_private.ai_generations TO imo_app;
GRANT SELECT, INSERT ON imo_private.aid_requests TO imo_app;
GRANT SELECT, INSERT ON imo_private.ai_ratings TO imo_app;
GRANT UPDATE (vote, updated_at) ON imo_private.ai_ratings TO imo_app;

CREATE POLICY ai_responses_read ON imo_private.ai_responses FOR SELECT TO imo_app
    USING ((SELECT nullif(current_setting('imo.account_id', true), '')::uuid) IS NOT NULL);
CREATE POLICY ai_responses_create ON imo_private.ai_responses FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.ai_generations g
        WHERE g.account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid) AND g.status = 'PENDING'
          AND g.question_version_id = ai_responses.question_version_id
          AND g.action = ai_responses.action AND g.language = ai_responses.language
    ));

CREATE POLICY ai_cache_read ON imo_private.ai_cache_entries FOR SELECT TO imo_app
    USING ((SELECT nullif(current_setting('imo.account_id', true), '')::uuid) IS NOT NULL);
CREATE POLICY ai_cache_create ON imo_private.ai_cache_entries FOR INSERT TO imo_app
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.ai_generations g
        WHERE g.account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid) AND g.status = 'PENDING'
          AND g.question_version_id = ai_cache_entries.question_version_id
          AND g.action = ai_cache_entries.action AND g.language = ai_cache_entries.language
    ));
CREATE POLICY ai_cache_replace ON imo_private.ai_cache_entries FOR UPDATE TO imo_app
    USING ((SELECT nullif(current_setting('imo.account_id', true), '')::uuid) IS NOT NULL)
    WITH CHECK (EXISTS (
        SELECT 1 FROM imo_private.ai_generations g
        WHERE g.account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid) AND g.status = 'PENDING'
          AND g.question_version_id = ai_cache_entries.question_version_id
          AND g.action = ai_cache_entries.action AND g.language = ai_cache_entries.language
    ));

CREATE POLICY ai_generations_read ON imo_private.ai_generations FOR SELECT TO imo_app
    USING ((SELECT nullif(current_setting('imo.account_id', true), '')::uuid) IS NOT NULL);
CREATE POLICY ai_generations_create ON imo_private.ai_generations FOR INSERT TO imo_app
    WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid) AND status = 'PENDING');
-- An account finishes its own generation; anyone may release one whose lease has expired.
CREATE POLICY ai_generations_finish ON imo_private.ai_generations FOR UPDATE TO imo_app
    USING (status = 'PENDING' AND (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid) OR expires_at < now()))
    WITH CHECK (status IN ('COMPLETED', 'FAILED'));

CREATE POLICY aid_requests_own_read ON imo_private.aid_requests FOR SELECT TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = aid_requests.family_id));
CREATE POLICY aid_requests_own_create ON imo_private.aid_requests FOR INSERT TO imo_app
    WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = aid_requests.family_id));

CREATE POLICY ai_ratings_own_read ON imo_private.ai_ratings FOR SELECT TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));
CREATE POLICY ai_ratings_own_create ON imo_private.ai_ratings FOR INSERT TO imo_app
    WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));
CREATE POLICY ai_ratings_own_edit ON imo_private.ai_ratings FOR UPDATE TO imo_app
    USING (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)) WITH CHECK (account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));

-- Review solution read: release a question's imported solution only for a submitted attempt
-- of the caller's current family.
CREATE FUNCTION imo_private.review_question_solution(target_attempt_id uuid, target_question_id uuid)
RETURNS TABLE (solution jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
    SELECT q.solution
    FROM imo_private.attempts a
    JOIN imo_private.families f ON f.id = a.family_id AND f.closed_at IS NULL
    JOIN imo_private.memberships m ON m.family_id = f.id AND m.ended_at IS NULL
    JOIN imo_private.paper_questions p
      ON p.paper_version_id = a.paper_version_id AND p.question_version_id = target_question_id
    JOIN imo_private.question_versions q ON q.id = p.question_version_id
    WHERE a.id = target_attempt_id
      AND a.status IN ('SUBMITTED', 'REVIEWED')
      AND m.account_id = nullif(pg_catalog.current_setting('imo.account_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION imo_private.review_question_solution(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION imo_private.review_question_solution(uuid, uuid) TO imo_app;

COMMIT;
