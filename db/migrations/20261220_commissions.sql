-- Commissions become an account-level feature that the platform admin
-- switches on or off (like iCal). When on, the account's owner sees their
-- own team's commission leaderboard; the platform admin never sees anyone's
-- earnings. Run once in the Supabase SQL editor. Safe to run again.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS commission_enabled boolean NOT NULL DEFAULT false;

-- Clean-up for anyone who ran the earlier draft of this migration, which
-- let the platform admin see and record each account's staff earnings.
DROP TABLE IF EXISTS "CommissionPayout";
ALTER TABLE "User" DROP COLUMN IF EXISTS commission_rate;
