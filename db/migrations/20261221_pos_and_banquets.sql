-- Restaurant POS and Banquets as account-level features that the platform
-- admin switches on or off (like iCal and commissions). Both are off by
-- default. Run once in the Supabase SQL editor. Safe to run again.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS pos_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS banquet_enabled boolean NOT NULL DEFAULT false;

-- ── Restaurant POS ──────────────────────────────────────────────────────
-- Orders copy the item name and price at the time of sale, so editing or
-- deleting a menu item never changes past orders.
CREATE TABLE IF NOT EXISTS "MenuItem" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      text NOT NULL,
  name          text NOT NULL,
  category      text NOT NULL DEFAULT 'Others',
  price         numeric(10, 2) NOT NULL CHECK (price >= 0),
  is_available  boolean NOT NULL DEFAULT true,
  "createdAt"   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS menu_item_owner_idx ON "MenuItem" (owner_id, category, name);

CREATE TABLE IF NOT EXISTS "PosOrder" (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        text NOT NULL,
  order_no        integer NOT NULL,                  -- #1, #2, … per account
  order_type      text NOT NULL DEFAULT 'DINE_IN',   -- DINE_IN | TAKEOUT | ROOM
  table_label     text,                              -- table no. or unit
  "bookingId"     text,                              -- optional: linked stay
  customer_name   text,
  status          text NOT NULL DEFAULT 'OPEN',      -- OPEN (unpaid tab) | PAID | VOID
  subtotal        numeric(10, 2) NOT NULL DEFAULT 0,
  discount        numeric(10, 2) NOT NULL DEFAULT 0,
  total           numeric(10, 2) NOT NULL DEFAULT 0,
  payment_method  text,                              -- CASH | GCASH | MAYA | BANK | CARD
  receiver_id     text,                              -- "Receiver" who took the money
  notes           text,
  void_reason     text,
  created_by      text,
  created_by_name text,
  "createdAt"     timestamptz NOT NULL DEFAULT now(),
  "paidAt"        timestamptz,
  UNIQUE (owner_id, order_no)
);
CREATE INDEX IF NOT EXISTS pos_order_owner_created_idx ON "PosOrder" (owner_id, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "PosOrderItem" (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id      uuid NOT NULL REFERENCES "PosOrder" (id) ON DELETE CASCADE,
  owner_id      text NOT NULL,
  menu_item_id  uuid,
  name          text NOT NULL,
  unit_price    numeric(10, 2) NOT NULL,
  qty           integer NOT NULL CHECK (qty > 0),
  line_total    numeric(10, 2) NOT NULL
);
CREATE INDEX IF NOT EXISTS pos_order_item_order_idx ON "PosOrderItem" (order_id);

-- ── Banquets ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "BanquetVenue" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     text NOT NULL,
  name         text NOT NULL,
  capacity     integer,
  base_rate    numeric(10, 2),
  notes        text,
  is_active    boolean NOT NULL DEFAULT true,
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banquet_venue_owner_idx ON "BanquetVenue" (owner_id);

CREATE TABLE IF NOT EXISTS "BanquetEvent" (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         text NOT NULL,
  venue_id         uuid NOT NULL REFERENCES "BanquetVenue" (id),
  client_name      text NOT NULL,
  contact_no       text,
  event_type       text,                             -- Birthday, Wedding, Debut, Corporate, Other
  event_date       date NOT NULL,
  start_time       text NOT NULL,                    -- "HH:MM", Manila time
  end_time         text NOT NULL,
  pax              integer,
  package_details  text,                             -- food, setup, inclusions
  total_fee        numeric(10, 2) NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'INQUIRY',  -- INQUIRY | CONFIRMED | COMPLETED | CANCELLED
  notes            text,
  created_by       text,
  created_by_name  text,
  "createdAt"      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banquet_event_owner_date_idx ON "BanquetEvent" (owner_id, event_date);
CREATE INDEX IF NOT EXISTS banquet_event_venue_date_idx ON "BanquetEvent" (venue_id, event_date);

-- Refunds are kind REFUND with a positive amount.
CREATE TABLE IF NOT EXISTS "BanquetPayment" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     uuid NOT NULL REFERENCES "BanquetEvent" (id) ON DELETE CASCADE,
  owner_id     text NOT NULL,
  kind         text NOT NULL DEFAULT 'PAYMENT',      -- DEPOSIT | PAYMENT | REFUND
  amount       numeric(10, 2) NOT NULL CHECK (amount > 0),
  method       text,
  receiver_id  text,
  paid_on      date NOT NULL DEFAULT CURRENT_DATE,
  notes        text,
  created_by   text,
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banquet_payment_event_idx ON "BanquetPayment" (event_id);

-- Server-only tables: the browser never queries them directly.
ALTER TABLE "MenuItem"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PosOrder"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PosOrderItem"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BanquetVenue"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BanquetEvent"   ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BanquetPayment" ENABLE ROW LEVEL SECURITY;
