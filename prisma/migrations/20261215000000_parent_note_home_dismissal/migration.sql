-- A child can remove a parent note from Home. The note stays in the parent's review.
ALTER TABLE "imo_private"."parent_notes" ADD COLUMN "hidden_from_home_at" TIMESTAMPTZ(6);

GRANT UPDATE (hidden_from_home_at) ON imo_private.parent_notes TO imo_app;

CREATE POLICY parent_notes_family_hide ON imo_private.parent_notes FOR UPDATE TO imo_app
    USING (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = parent_notes.family_id))
    WITH CHECK (EXISTS (SELECT 1 FROM imo_private.families f WHERE f.id = parent_notes.family_id));
