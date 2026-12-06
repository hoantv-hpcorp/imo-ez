BEGIN;

CREATE TYPE "imo_private"."family_role" AS ENUM ('ADMIN', 'MEMBER');

CREATE TABLE "imo_private"."accounts" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "imo_private"."families" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    CONSTRAINT "families_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "imo_private"."memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "role" "imo_private"."family_role" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "memberships_account_id_fkey" FOREIGN KEY ("account_id")
        REFERENCES "imo_private"."accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "memberships_family_id_fkey" FOREIGN KEY ("family_id")
        REFERENCES "imo_private"."families"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "memberships_account_id_idx" ON "imo_private"."memberships"("account_id");
CREATE INDEX "memberships_family_id_idx" ON "imo_private"."memberships"("family_id");
CREATE UNIQUE INDEX "memberships_active_account_key" ON "imo_private"."memberships"("account_id")
    WHERE "ended_at" IS NULL;
CREATE UNIQUE INDEX "memberships_active_admin_key" ON "imo_private"."memberships"("family_id")
    WHERE "ended_at" IS NULL AND "role" = 'ADMIN';

ALTER TABLE "imo_private"."accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "imo_private"."families" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "imo_private"."memberships" ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON "imo_private"."accounts", "imo_private"."families", "imo_private"."memberships"
    TO imo_app;

CREATE POLICY account_self_read ON "imo_private"."accounts" FOR SELECT TO imo_app
    USING (id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid));

CREATE POLICY membership_self_read ON "imo_private"."memberships" FOR SELECT TO imo_app
    USING (
        ended_at IS NULL
        AND account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
    );

CREATE POLICY family_member_read ON "imo_private"."families" FOR SELECT TO imo_app
    USING (
        closed_at IS NULL
        AND EXISTS (
            SELECT 1 FROM "imo_private"."memberships" m
            WHERE m.family_id = families.id
              AND m.ended_at IS NULL
              AND m.account_id = (SELECT nullif(current_setting('imo.account_id', true), '')::uuid)
        )
    );

COMMIT;
