-- Staffing add-on: schedules, time clock, timesheets, leave and payroll.
-- Off by default; the platform admin switches it on per account. Run once in
-- the Supabase SQL editor. Safe to run again.
--
-- Before running, it helps to see what "Employee" already has:
--   select column_name, data_type, is_nullable, column_default
--   from information_schema.columns where table_name = 'Employee';
-- This file only adds columns that are missing. Ids of "Employee" rows are
-- stored as text in the new tables (no foreign keys), so it works whether
-- "Employee".id is text or uuid. Every query filters on owner_id.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS staffing_enabled boolean NOT NULL DEFAULT false;

-- ── Employee: one row per person on the schedule ─────────────────────────
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS owner_id text;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS pay_type text NOT NULL DEFAULT 'HOURLY';
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS base_rate numeric(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS kiosk_pin_hash text;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS can_schedule boolean NOT NULL DEFAULT false;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS can_approve_timesheets boolean NOT NULL DEFAULT false;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS can_approve_leave boolean NOT NULL DEFAULT false;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS color text;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
-- Weekdays off (0 = Sunday … 6 = Saturday), for rest-day pay.
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS rest_days smallint[] NOT NULL DEFAULT '{0}';
-- Personal calendar feed and shift reminders.
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS ical_token text;
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS reminder_time time NOT NULL DEFAULT '20:00';
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS reminder_days_ahead integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  ALTER TABLE "Employee" ADD CONSTRAINT employee_pay_type_check CHECK (pay_type IN ('HOURLY', 'DAILY', 'MONTHLY'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Backfill the account from the linked login: a staff member's owner_id, or
-- the owner's own id when the employee is the owner.
UPDATE "Employee" e
   SET owner_id = COALESCE(u.owner_id::text, u.id::text)
  FROM "User" u
 WHERE e.owner_id IS NULL
   AND e."userId" IS NOT NULL
   AND e."userId"::text = u.id::text;

CREATE INDEX IF NOT EXISTS employee_owner_idx ON "Employee" (owner_id);

-- Pay rates and kiosk PIN hashes now live on "Employee", so the public anon
-- key must not read it. The app only reads it on the server (service role).
ALTER TABLE "Employee" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'Employee') THEN
    RAISE WARNING 'Employee has row-level security policies. Check none lets anon or authenticated read it: it now holds pay rates and PIN hashes.';
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS employee_ical_token_idx ON "Employee" (ical_token) WHERE ical_token IS NOT NULL;

-- ── Older tables with the same names ─────────────────────────────────────
-- An earlier schema may already hold tables called "Shift", "Holiday",
-- "LeaveRequest" and so on, without owner_id. The app never reads them. Move
-- them, data and all, into the legacy_staffing schema so the new ones can be
-- created; nothing is dropped. Tables this migration made are left alone.
CREATE SCHEMA IF NOT EXISTS legacy_staffing;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['StaffSettings','ShiftTemplate','Shift','ShiftRequest',
    'Availability','TimeEntry','BreakEntry','KioskDevice','KioskAttempt','LeaveType',
    'LeaveAllowance','LeaveRequest','PayRule','Holiday','PayPeriod','PayLine',
    'StaffNotification']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables
                WHERE table_schema = 'public' AND table_name = t)
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = t AND column_name = 'owner_id')
    THEN
      IF EXISTS (SELECT 1 FROM information_schema.tables
                  WHERE table_schema = 'legacy_staffing' AND table_name = t) THEN
        RAISE EXCEPTION 'public."%" has no owner_id and legacy_staffing."%" already exists. Rename one of them, then run this again.', t, t;
      END IF;
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy_staffing', t);
      RAISE NOTICE 'Moved the older public."%" to legacy_staffing."%"', t, t;
    END IF;
  END LOOP;
END $$;

-- ── Settings (one row per account) ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS "StaffSettings" (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                  text NOT NULL UNIQUE,
  require_shift_acceptance  boolean NOT NULL DEFAULT false,
  allow_self_timesheets     boolean NOT NULL DEFAULT false,
  allow_auto_swaps          boolean NOT NULL DEFAULT false,
  auto_clockout_time        time,
  late_grace_minutes        integer NOT NULL DEFAULT 5 CHECK (late_grace_minutes >= 0),
  geofence                  jsonb,          -- [{ "propertyId", "lat", "lng", "radius_m" }]
  ip_allowlist              text[] NOT NULL DEFAULT '{}',
  kiosk_photo               boolean NOT NULL DEFAULT false,
  leave_visibility          text NOT NULL DEFAULT 'OWN' CHECK (leave_visibility IN ('OWN', 'APPROVED', 'ALL')),
  pay_period                text NOT NULL DEFAULT 'SEMI_MONTHLY' CHECK (pay_period IN ('SEMI_MONTHLY', 'WEEKLY', 'MONTHLY')),
  ot_daily_hours            numeric(4, 2) NOT NULL DEFAULT 8 CHECK (ot_daily_hours > 0),
  daily_hour_cap            numeric(4, 2) NOT NULL DEFAULT 12,
  weekly_hour_cap           numeric(5, 2) NOT NULL DEFAULT 48,
  min_rest_hours            numeric(4, 2) NOT NULL DEFAULT 8,
  -- Working days a year, for a monthly salary's hourly equivalent (rate × 12 ÷ days ÷ 8).
  monthly_divisor_days      integer NOT NULL DEFAULT 261 CHECK (monthly_divisor_days > 0),
  "createdAt"               timestamptz NOT NULL DEFAULT now()
);

-- ── Schedule ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ShiftTemplate" (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       text NOT NULL,
  name           text NOT NULL,
  start_time     time NOT NULL,
  end_time       time NOT NULL,          -- before start_time = ends the next day
  break_minutes  integer NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  position       text,
  "propertyId"   text,
  color          text,
  "createdAt"    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shift_template_owner_idx ON "ShiftTemplate" (owner_id, name);

CREATE TABLE IF NOT EXISTS "Shift" (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       text NOT NULL,
  "employeeId"   text,                   -- null = open shift
  shift_date     date NOT NULL,          -- Manila date the shift starts
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  break_minutes  integer NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  position       text,
  "propertyId"   text,
  notes          text,
  status         text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED')),
  accepted_at    timestamptz,
  pay_override   jsonb,                  -- { "multiplier": 1.5 } | { "rate": 100 } | { "total": 800 }
  published_at   timestamptz,
  "createdAt"    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shift_ends_after_start CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS shift_owner_date_idx ON "Shift" (owner_id, shift_date);
CREATE INDEX IF NOT EXISTS shift_owner_employee_idx ON "Shift" (owner_id, "employeeId", starts_at);

CREATE TABLE IF NOT EXISTS "ShiftRequest" (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            text NOT NULL,
  type                text NOT NULL CHECK (type IN ('PICKUP', 'DROP', 'SWAP')),
  "shiftId"           uuid NOT NULL REFERENCES "Shift" (id) ON DELETE CASCADE,
  "requesterId"       text NOT NULL,
  "targetEmployeeId"  text,
  "targetShiftId"     uuid REFERENCES "Shift" (id) ON DELETE CASCADE,
  status              text NOT NULL DEFAULT 'PENDING'
                      CHECK (status IN ('PENDING', 'ACCEPTED_BY_PEER', 'APPROVED', 'REJECTED', 'CANCELLED')),
  note                text,
  decided_by          text,
  decided_at          timestamptz,
  "createdAt"         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shift_request_owner_idx ON "ShiftRequest" (owner_id, status, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "Availability" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      text NOT NULL,
  "employeeId"  text NOT NULL,
  weekday       smallint CHECK (weekday BETWEEN 0 AND 6),
  date          date,
  start_time    time,                    -- null start and end = all day
  end_time      time,
  kind          text NOT NULL DEFAULT 'UNAVAILABLE' CHECK (kind IN ('AVAILABLE', 'UNAVAILABLE')),
  repeat        text NOT NULL DEFAULT 'NONE' CHECK (repeat IN ('NONE', 'WEEKLY')),
  "createdAt"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT availability_day CHECK ((weekday IS NOT NULL) OR (date IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS availability_owner_idx ON "Availability" (owner_id, "employeeId");

-- ── Time clock and timesheets ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "TimeEntry" (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        text NOT NULL,
  "employeeId"    text NOT NULL,
  "shiftId"       uuid REFERENCES "Shift" (id) ON DELETE SET NULL,
  clock_in        timestamptz NOT NULL,
  clock_out       timestamptz,
  break_minutes   integer NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  source          text NOT NULL DEFAULT 'WEB' CHECK (source IN ('KIOSK', 'WEB', 'MOBILE', 'MANUAL', 'AUTO')),
  clock_in_lat    double precision,
  clock_in_lng    double precision,
  clock_out_lat   double precision,
  clock_out_lng   double precision,
  clock_in_ip     text,
  photo_url       text,
  is_late         boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'SUBMITTED', 'APPROVED', 'REJECTED')),
  approved_by     text,
  approved_at     timestamptz,
  edited_by       text,
  edit_reason     text,
  auto_closed     boolean NOT NULL DEFAULT false,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT time_entry_out_after_in CHECK (clock_out IS NULL OR clock_out > clock_in)
);
CREATE INDEX IF NOT EXISTS time_entry_owner_idx ON "TimeEntry" (owner_id, clock_in DESC);
CREATE INDEX IF NOT EXISTS time_entry_employee_idx ON "TimeEntry" (owner_id, "employeeId", clock_in DESC);
-- At most one open punch per person.
CREATE UNIQUE INDEX IF NOT EXISTS time_entry_one_open_idx ON "TimeEntry" (owner_id, "employeeId") WHERE status = 'OPEN';

CREATE TABLE IF NOT EXISTS "BreakEntry" (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        text NOT NULL,
  "timeEntryId"   uuid NOT NULL REFERENCES "TimeEntry" (id) ON DELETE CASCADE,
  started_at      timestamptz NOT NULL,
  ended_at        timestamptz,
  paid            boolean NOT NULL DEFAULT false,
  "createdAt"     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS break_entry_owner_idx ON "BreakEntry" (owner_id, "timeEntryId");

-- A tablet signed in once by the owner, for PIN clock-in.
CREATE TABLE IF NOT EXISTS "KioskDevice" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      text NOT NULL,
  name          text NOT NULL,
  token_hash    text NOT NULL UNIQUE,
  last_seen_at  timestamptz,
  revoked_at    timestamptz,
  "createdAt"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kiosk_device_owner_idx ON "KioskDevice" (owner_id);

-- Failed PIN tries, for rate limiting.
CREATE TABLE IF NOT EXISTS "KioskAttempt" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      text NOT NULL,
  "employeeId"  text,
  ip            text,
  "createdAt"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kiosk_attempt_owner_idx ON "KioskAttempt" (owner_id, "createdAt" DESC);

-- ── Leave ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "LeaveType" (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                  text NOT NULL,
  name                      text NOT NULL,
  paid                      boolean NOT NULL DEFAULT true,
  counts_against_allowance  boolean NOT NULL DEFAULT true,
  color                     text,
  is_active                 boolean NOT NULL DEFAULT true,
  "createdAt"               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

CREATE TABLE IF NOT EXISTS "LeaveAllowance" (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          text NOT NULL,
  "employeeId"      text NOT NULL,
  "leaveTypeId"     uuid NOT NULL REFERENCES "LeaveType" (id) ON DELETE CASCADE,
  year              integer NOT NULL,
  days              numeric(5, 2) NOT NULL DEFAULT 0,
  accrual_percent   numeric(5, 2),
  carried_over      numeric(5, 2) NOT NULL DEFAULT 0,
  "createdAt"       timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("employeeId", "leaveTypeId", year)
);
CREATE INDEX IF NOT EXISTS leave_allowance_owner_idx ON "LeaveAllowance" (owner_id, year);

CREATE TABLE IF NOT EXISTS "LeaveRequest" (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        text NOT NULL,
  "employeeId"    text NOT NULL,
  "leaveTypeId"   uuid NOT NULL REFERENCES "LeaveType" (id),
  start_date      date NOT NULL,
  end_date        date NOT NULL,
  half_day        boolean NOT NULL DEFAULT false,
  days            numeric(5, 2) NOT NULL,
  reason          text,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by      text,
  decided_at      timestamptz,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_dates CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS leave_request_owner_idx ON "LeaveRequest" (owner_id, start_date);

-- ── Pay ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "PayRule" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     text NOT NULL,
  name         text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('WEEKDAY', 'TIME_OF_DAY', 'HOLIDAY', 'PROPERTY', 'OVERTIME')),
  config       jsonb NOT NULL DEFAULT '{}',
  mode         text NOT NULL DEFAULT 'MULTIPLIER' CHECK (mode IN ('MULTIPLIER', 'FIXED_RATE')),
  value        numeric(10, 4) NOT NULL CHECK (value >= 0),
  priority     integer NOT NULL DEFAULT 0,
  is_active    boolean NOT NULL DEFAULT true,
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pay_rule_owner_idx ON "PayRule" (owner_id, kind);

CREATE TABLE IF NOT EXISTS "Holiday" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     text NOT NULL,
  date         date NOT NULL,
  name         text NOT NULL,
  type         text NOT NULL CHECK (type IN ('REGULAR', 'SPECIAL')),
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, date)
);

CREATE TABLE IF NOT EXISTS "PayPeriod" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     text NOT NULL,
  start_date   date NOT NULL,
  end_date     date NOT NULL,
  status       text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'EXPORTED')),
  locked_by    text,
  locked_at    timestamptz,
  "createdAt"  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, start_date, end_date),
  CONSTRAINT pay_period_dates CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS "PayLine" (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         text NOT NULL,
  "periodId"       uuid NOT NULL REFERENCES "PayPeriod" (id) ON DELETE CASCADE,
  "employeeId"     text NOT NULL,
  regular_hours    numeric(8, 2) NOT NULL DEFAULT 0,
  overtime_hours   numeric(8, 2) NOT NULL DEFAULT 0,
  night_hours      numeric(8, 2) NOT NULL DEFAULT 0,
  holiday_hours    numeric(8, 2) NOT NULL DEFAULT 0,
  rest_day_hours   numeric(8, 2) NOT NULL DEFAULT 0,
  leave_hours      numeric(8, 2) NOT NULL DEFAULT 0,
  gross            numeric(12, 2) NOT NULL DEFAULT 0,
  breakdown        jsonb NOT NULL DEFAULT '[]',
  deductions       jsonb,                -- statutory deductions, later
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("periodId", "employeeId")
);
CREATE INDEX IF NOT EXISTS pay_line_owner_idx ON "PayLine" (owner_id, "periodId");

-- ── Notifications (also the outbox for publishing the schedule) ─────────
CREATE TABLE IF NOT EXISTS "StaffNotification" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      text NOT NULL,
  "employeeId"  text,                    -- null = to the owner
  kind          text NOT NULL,
  payload       jsonb NOT NULL DEFAULT '{}',
  channel       text NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('EMAIL', 'IN_APP')),
  status        text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'SENT', 'FAILED')),
  send_after    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  read_at       timestamptz,
  error         text,
  "createdAt"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_notification_owner_idx ON "StaffNotification" (owner_id, "employeeId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS staff_notification_queue_idx ON "StaffNotification" (status, send_after) WHERE status = 'QUEUED';

-- Server-only tables: row-level security on, no policies, so the anon key
-- can't read them. API routes use the service role and filter on owner_id.
ALTER TABLE "StaffSettings"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShiftTemplate"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Shift"              ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ShiftRequest"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Availability"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TimeEntry"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BreakEntry"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KioskDevice"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "KioskAttempt"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeaveType"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeaveAllowance"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeaveRequest"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayRule"            ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Holiday"            ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayPeriod"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayLine"            ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StaffNotification"  ENABLE ROW LEVEL SECURITY;
