-- Double-booking guard in the database itself.
--
-- The bookings API already checks for clashes, but the check and the save are
-- two steps: two people saving the same slot at the same moment could both
-- get through. This trigger runs the same rule inside the save, one booking
-- per unit at a time (a lock per unit), so the second save is refused.
--
-- The rule (same as lib/booking-conflict.ts):
--   * A unit holds one Day (Short) and one Night (Short) stay at once.
--   * Any other stay (Long, Custom, no stay type) takes the whole unit.
--   * Cancelled and checked-out stays don't hold the unit.
-- Airbnb imports (source = 'AIRBNB') are never refused: that booking has
-- already happened on Airbnb. The app flags those clashes instead.
--
-- Only new bookings, and edits that change the unit, dates, stay type or bring
-- a booking back from cancelled/checked out, are checked. So an old clash
-- already in the data never stops someone editing notes or payments.
--
-- Run once in the Supabase SQL editor. Safe to run again.

CREATE OR REPLACE FUNCTION booking_short_kind(stay text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN lower(coalesce(stay, '')) NOT LIKE '%(short)%' THEN NULL
    WHEN lower(btrim(stay)) LIKE 'day%' THEN 'day'
    WHEN lower(btrim(stay)) LIKE 'night%' THEN 'night'
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION booking_clash_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  kind text;
  other_kind text;
  blocker text;
  overlap_count int;
BEGIN
  IF NEW.status::text IN ('CANCELLED', 'CHECKED_OUT') THEN RETURN NEW; END IF;
  IF coalesce(NEW.source::text, '') = 'AIRBNB' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status::text NOT IN ('CANCELLED', 'CHECKED_OUT')
     AND NEW."propertyId" IS NOT DISTINCT FROM OLD."propertyId"
     AND NEW."checkIn" IS NOT DISTINCT FROM OLD."checkIn"
     AND NEW."checkOut" IS NOT DISTINCT FROM OLD."checkOut"
     AND NEW."stayType"::text IS NOT DISTINCT FROM OLD."stayType"::text THEN
    RETURN NEW;
  END IF;

  -- One save per unit at a time; released when the save commits.
  PERFORM pg_advisory_xact_lock(hashtext('booking:' || NEW."propertyId"::text));

  kind := booking_short_kind(NEW."stayType"::text);
  other_kind := CASE kind WHEN 'day' THEN 'night' WHEN 'night' THEN 'day' END;

  SELECT b."guestName" INTO blocker
  FROM "Booking" b
  WHERE b."propertyId" = NEW."propertyId"
    AND b.id IS DISTINCT FROM NEW.id
    AND b.status::text NOT IN ('CANCELLED', 'CHECKED_OUT')
    AND b."checkIn" < NEW."checkOut"
    AND b."checkOut" > NEW."checkIn"
    AND (kind IS NULL OR booking_short_kind(b."stayType"::text) IS DISTINCT FROM other_kind)
  LIMIT 1;
  IF blocker IS NOT NULL THEN
    RAISE EXCEPTION 'Booking conflict: this unit is already booked by % for these dates.', blocker
      USING ERRCODE = '23P01';
  END IF;

  SELECT count(*) INTO overlap_count
  FROM "Booking" b
  WHERE b."propertyId" = NEW."propertyId"
    AND b.id IS DISTINCT FROM NEW.id
    AND b.status::text NOT IN ('CANCELLED', 'CHECKED_OUT')
    AND b."checkIn" < NEW."checkOut"
    AND b."checkOut" > NEW."checkIn";
  IF overlap_count >= 2 THEN
    RAISE EXCEPTION 'Booking conflict: a Day and a Night stay already cover these dates.'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS booking_clash_guard ON "Booking";
CREATE TRIGGER booking_clash_guard
  BEFORE INSERT OR UPDATE ON "Booking"
  FOR EACH ROW EXECUTE FUNCTION booking_clash_guard();
