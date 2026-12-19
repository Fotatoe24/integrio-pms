-- Invites no longer store or email a temporary password: the invitee gets a
-- one-time link to choose their own. Clean up what the old flow left behind.
-- Run once in the Supabase SQL editor. Safe to run again.
--
-- 1. See who still has a plain-text temporary password on file (these are
--    people invited the old way who never changed it). Their password still
--    works after step 2; for a clean break, use "Resend invite" on
--    Owner → Employees, which replaces it with a new one-time link.
--      select id, name, email, status, invited_at
--        from "User" where temp_password is not null order by invited_at;

-- 2. Remove the plain-text copies.
UPDATE "User" SET temp_password = NULL WHERE temp_password IS NOT NULL;

-- 3. Reset links are now stored as a SHA-256 of the token. Links issued
--    before this change (plain tokens, valid for an hour) stop working.
UPDATE "User" SET reset_token = NULL, reset_token_expires = NULL
 WHERE reset_token IS NOT NULL
   AND reset_token_expires < now() + interval '2 hours';
