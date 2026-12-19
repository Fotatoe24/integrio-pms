-- Rate limiting for sign-in, forgot-password and reset-password.
-- Run once in the Supabase SQL editor. Safe to run again.
-- Until this runs, limits are kept in memory per server instance (weaker).
CREATE TABLE IF NOT EXISTS "AuthAttempt" (
  id           bigserial PRIMARY KEY,
  key          text NOT NULL,          -- e.g. "login:ip:1.2.3.4", "login:id:ana@example.com"
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_attempt_key_idx ON "AuthAttempt" (key, "createdAt" DESC);
ALTER TABLE "AuthAttempt" ENABLE ROW LEVEL SECURITY;
