ALTER TABLE "auth_sessions"
  ALTER COLUMN "family_id" TYPE TEXT USING "family_id"::text;

ALTER TABLE "auth_sessions"
  ADD COLUMN "family_expires_at" TIMESTAMPTZ(6);

UPDATE "auth_sessions"
SET "family_expires_at" = "expires_at"
WHERE "family_expires_at" IS NULL;

ALTER TABLE "auth_sessions"
  ALTER COLUMN "family_expires_at" SET NOT NULL;

ALTER TABLE "auth_sessions"
  ADD COLUMN "used_at" TIMESTAMPTZ(6);
