-- AlterTable
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMP(3);

-- Emails are compared in lowercase from now on. Two accounts that differ only in case need a person to decide,
-- so stop here and name them by id.
DO $$
DECLARE clashes TEXT;
BEGIN
  SELECT string_agg(ids, '; ') INTO clashes
  FROM (SELECT string_agg("id"::text, ', ') AS ids FROM "users" GROUP BY lower("email") HAVING count(*) > 1) d;
  IF clashes IS NOT NULL THEN
    RAISE EXCEPTION 'Accounts share an email apart from letter case, resolve these user ids first: %', clashes;
  END IF;
END $$;

UPDATE "users" SET "email" = lower("email") WHERE "email" <> lower("email");

CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));
