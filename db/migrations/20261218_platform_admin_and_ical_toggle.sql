-- Platform admin role + account-level iCal switch + admin audit log.
-- Run once in the Supabase SQL editor (or `supabase db push`). Safe to re-run.

-- 1. Allow the SUPER_ADMIN role.
--    If "User".role is a Postgres enum, add the value; if it's plain text,
--    nothing to do.
DO $$
DECLARE
  role_type text;
BEGIN
  SELECT t.typname INTO role_type
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_type t ON t.oid = a.atttypid
  WHERE c.relname = 'User' AND a.attname = 'role' AND t.typtype = 'e';

  IF role_type IS NOT NULL THEN
    EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', role_type, 'SUPER_ADMIN');
  END IF;
END $$;

-- 2. Account-level iCal / Airbnb sync switch. Lives on the owner's User row;
--    staff inherit it through owner_id. Defaults to ON so nothing changes
--    for existing accounts.
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS ical_enabled boolean NOT NULL DEFAULT true;

-- 3. Record of what platform admins changed.
CREATE TABLE IF NOT EXISTS "AdminAuditLog" (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  admin_id    text NOT NULL,
  admin_name  text,
  action      text NOT NULL,
  target_id   text,
  target_name text,
  details     jsonb
);
CREATE INDEX IF NOT EXISTS admin_audit_log_created_idx
  ON "AdminAuditLog" ("createdAt" DESC);

-- Only the server (service-role key) reads or writes the audit log.
ALTER TABLE "AdminAuditLog" ENABLE ROW LEVEL SECURITY;

-- 4. Make yourself the first platform admin (edit the email, then run):
-- UPDATE "User" SET role = 'SUPER_ADMIN' WHERE email = 'you@example.com';
