-- Commissions move from the owner dashboard to the platform admin.
-- Run once in the Supabase SQL editor. Safe to run again.

-- Commission per booking for each business account, set by the platform
-- admin. Stored on the account owner's row; defaults to the old fixed ₱100.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS commission_rate numeric NOT NULL DEFAULT 100;

-- One row per person per month once the admin marks their commission paid.
-- `person` is the normalised "booked by" value (bookings store a name).
CREATE TABLE IF NOT EXISTS "CommissionPayout" (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    text NOT NULL,
  month       text NOT NULL,              -- 'YYYY-MM'
  person      text NOT NULL,
  person_name text,
  bookings    integer NOT NULL DEFAULT 0,
  amount      numeric NOT NULL DEFAULT 0,
  paid_at     timestamptz NOT NULL DEFAULT now(),
  paid_by     text,
  UNIQUE (owner_id, month, person)
);

-- Only the server (service role) touches this table.
ALTER TABLE "CommissionPayout" ENABLE ROW LEVEL SECURITY;
