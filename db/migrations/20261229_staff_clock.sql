-- Staffing step 4, the time clock: a private bucket for kiosk punch photos.
-- The tables (TimeEntry, BreakEntry, KioskDevice, KioskAttempt) came with
-- 20261223_staffing.sql. Run once in the Supabase SQL editor. Safe to run again.

-- Private: photos are written by the server (service role) under
-- <owner id>/<employee id>/<timestamp>.jpg and shown to the owner through
-- short-lived signed links, never a public URL. The kiosk sends a small
-- JPEG (about 320 px), so 400 KB is plenty.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-photos', 'staff-photos', false, 409600, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The cron finds published shifts that started in the last 12 hours.
create index if not exists shift_published_start_idx on "Shift" (status, starts_at) where status = 'PUBLISHED';
