-- Inventory add-on: consumables, linens and assets across storage, units and
-- laundry, with a movement log. Off by default; the platform admin switches
-- it on per account. Run once in the Supabase SQL editor. Safe to run again.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS inventory_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "InventoryItem" (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       text NOT NULL,
  name           text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('CONSUMABLE', 'LINEN', 'ASSET')),
  category       text NOT NULL DEFAULT 'General',      -- Toiletries, Bedding, Kitchen, …
  uom            text NOT NULL DEFAULT 'pcs',          -- pcs, set, pack, bottle, roll, box
  sku            text,
  cost_per_unit  numeric(10, 2) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
  reorder_level  integer NOT NULL DEFAULT 0 CHECK (reorder_level >= 0), -- storage total at or below this = low stock
  is_active      boolean NOT NULL DEFAULT true,
  notes          text,
  "createdAt"    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_item_owner_idx ON "InventoryItem" (owner_id, kind, name);

-- Storerooms and laundries. Units are "Property" rows, not stored here.
CREATE TABLE IF NOT EXISTS "InventoryLocation" (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('STORAGE', 'LAUNDRY')),
  name         text NOT NULL,
  is_active    boolean NOT NULL DEFAULT true,
  "createdAt"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_location_owner_idx ON "InventoryLocation" (owner_id, kind);

-- Current quantity per item per location. Only inventory_move() changes it.
-- location_id is an "InventoryLocation".id for STORAGE/LAUNDRY, or a
-- "Property".id for UNIT.
CREATE TABLE IF NOT EXISTS "InventoryStock" (
  owner_id       text NOT NULL,
  item_id        uuid NOT NULL REFERENCES "InventoryItem" (id) ON DELETE CASCADE,
  location_kind  text NOT NULL CHECK (location_kind IN ('STORAGE', 'LAUNDRY', 'UNIT')),
  location_id    text NOT NULL,
  qty            integer NOT NULL DEFAULT 0 CHECK (qty >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, location_kind, location_id)
);
CREATE INDEX IF NOT EXISTS inventory_stock_owner_loc_idx ON "InventoryStock" (owner_id, location_kind, location_id);

-- How many of an item each unit should hold.
CREATE TABLE IF NOT EXISTS "InventoryPar" (
  owner_id     text NOT NULL,
  item_id      uuid NOT NULL REFERENCES "InventoryItem" (id) ON DELETE CASCADE,
  property_id  text NOT NULL,
  par_qty      integer NOT NULL CHECK (par_qty >= 0),
  PRIMARY KEY (item_id, property_id)
);
CREATE INDEX IF NOT EXISTS inventory_par_owner_prop_idx ON "InventoryPar" (owner_id, property_id);

CREATE TABLE IF NOT EXISTS "InventoryCount" (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         text NOT NULL,
  location_kind    text NOT NULL CHECK (location_kind IN ('STORAGE', 'LAUNDRY', 'UNIT')),
  location_id      text NOT NULL,
  status           text NOT NULL DEFAULT 'DRAFT',   -- DRAFT | SUBMITTED | APPLIED | DISCARDED
  notes            text,
  counted_by       text,
  counted_by_name  text,
  applied_by       text,
  "createdAt"      timestamptz NOT NULL DEFAULT now(),
  submitted_at     timestamptz,
  applied_at       timestamptz
);
CREATE INDEX IF NOT EXISTS inventory_count_owner_idx ON "InventoryCount" (owner_id, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "InventoryCountLine" (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id       uuid NOT NULL REFERENCES "InventoryCount" (id) ON DELETE CASCADE,
  owner_id       text NOT NULL,
  item_id        uuid NOT NULL REFERENCES "InventoryItem" (id) ON DELETE CASCADE,
  expected_qty   integer NOT NULL,         -- system qty when the count was started
  counted_qty    integer CHECK (counted_qty >= 0), -- null = not counted yet
  applied_delta  integer,                  -- counted minus system qty at apply time
  UNIQUE (count_id, item_id)
);

-- The log. Never updated or deleted by the app.
CREATE TABLE IF NOT EXISTS "InventoryMovement" (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         text NOT NULL,
  item_id          uuid NOT NULL REFERENCES "InventoryItem" (id) ON DELETE CASCADE,
  type             text NOT NULL CHECK (type IN ('RECEIVE','TRANSFER','USE','DAMAGED','MISSING','COUNT_ADJUST')),
  qty              integer NOT NULL CHECK (qty > 0),
  from_kind        text,
  from_id          text,
  to_kind          text,
  to_id            text,
  unit_cost        numeric(10, 2) NOT NULL DEFAULT 0,  -- item cost at the time (purchase cost for RECEIVE)
  supplier         text,
  "bookingId"      text,
  count_id         uuid,
  reason           text,
  created_by       text,
  created_by_name  text,
  "createdAt"      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_movement_owner_created_idx ON "InventoryMovement" (owner_id, "createdAt" DESC);
CREATE INDEX IF NOT EXISTS inventory_movement_item_idx ON "InventoryMovement" (item_id, "createdAt" DESC);

-- Applies one movement atomically: checks the source has enough, moves the
-- quantity and writes the log row. Raises INSUFFICIENT_STOCK:<available>
-- if the source would go below zero. Callers (API routes) must already have
-- checked that the locations belong to p_owner.
CREATE OR REPLACE FUNCTION inventory_move(
  p_owner      text,
  p_item       uuid,
  p_type       text,
  p_qty        integer,
  p_from_kind  text,
  p_from_id    text,
  p_to_kind    text,
  p_to_id      text,
  p_unit_cost  numeric DEFAULT NULL,
  p_supplier   text DEFAULT NULL,
  p_booking    text DEFAULT NULL,
  p_count      uuid DEFAULT NULL,
  p_reason     text DEFAULT NULL,
  p_user       text DEFAULT NULL,
  p_user_name  text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
  v_have integer;
  v_cost numeric;
  v_id   uuid;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY';
  END IF;
  IF p_from_kind IS NULL AND p_to_kind IS NULL THEN
    RAISE EXCEPTION 'NO_LOCATION';
  END IF;

  SELECT cost_per_unit INTO v_cost
    FROM "InventoryItem" WHERE id = p_item AND owner_id = p_owner;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;

  IF p_from_kind IS NOT NULL THEN
    SELECT qty INTO v_have FROM "InventoryStock"
      WHERE item_id = p_item AND location_kind = p_from_kind AND location_id = p_from_id
      FOR UPDATE;
    IF COALESCE(v_have, 0) < p_qty THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK:%', COALESCE(v_have, 0);
    END IF;
    UPDATE "InventoryStock" SET qty = qty - p_qty, updated_at = now()
      WHERE item_id = p_item AND location_kind = p_from_kind AND location_id = p_from_id;
  END IF;

  IF p_to_kind IS NOT NULL THEN
    INSERT INTO "InventoryStock" (owner_id, item_id, location_kind, location_id, qty)
      VALUES (p_owner, p_item, p_to_kind, p_to_id, p_qty)
    ON CONFLICT (item_id, location_kind, location_id)
      DO UPDATE SET qty = "InventoryStock".qty + EXCLUDED.qty, updated_at = now();
  END IF;

  IF p_type = 'RECEIVE' AND p_unit_cost IS NOT NULL THEN
    UPDATE "InventoryItem" SET cost_per_unit = p_unit_cost WHERE id = p_item;
    v_cost := p_unit_cost;
  END IF;

  INSERT INTO "InventoryMovement" (
    owner_id, item_id, type, qty, from_kind, from_id, to_kind, to_id,
    unit_cost, supplier, "bookingId", count_id, reason, created_by, created_by_name
  ) VALUES (
    p_owner, p_item, p_type, p_qty, p_from_kind, p_from_id, p_to_kind, p_to_id,
    COALESCE(v_cost, 0), p_supplier, p_booking, p_count, p_reason, p_user, p_user_name
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- Supabase exposes public functions over the REST API. Only the server
-- (service role) may call this one.
REVOKE EXECUTE ON FUNCTION inventory_move(text, uuid, text, integer, text, text, text, text, numeric, text, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;

ALTER TABLE "InventoryItem"      ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryLocation"  ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryStock"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryPar"       ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryCount"     ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryCountLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryMovement"  ENABLE ROW LEVEL SECURITY;
