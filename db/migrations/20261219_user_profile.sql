-- Profile page: photo, phone and avatar colour for every user.
-- Run once in the Supabase SQL editor. Safe to run again.

alter table "User" add column if not exists avatar_url text;
alter table "User" add column if not exists phone text;
alter table "User" add column if not exists "avatarColor" text;
alter table "User" add column if not exists theme_preference text;

-- Public bucket for profile photos. Files are written only by the server
-- (service role) under <user id>/avatar-<timestamp>.<ext>; the browser
-- shrinks photos to about 512 px before upload, so 1 MB is plenty.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
