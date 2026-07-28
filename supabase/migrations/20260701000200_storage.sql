-- Storage buckets and their policies.
--
-- NO BUCKET IS PUBLIC. Every read goes through a short-lived signed URL issued
-- only after the storage policy has confirmed ownership.
--
-- Object key convention, relied on by every policy below:
--     <user_id>/<screenshot_id>/<filename>
--
-- The first path segment is the owner's uuid, so `(storage.foldername(name))[1]`
-- is the ownership check. A user cannot write outside their own prefix.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  -- Redacted derivatives. The only images ever sent for cloud processing.
  ('screenshots-redacted', 'screenshots-redacted', false, 10485760,
   array['image/jpeg', 'image/png', 'image/webp']),
  -- Originals. Written ONLY when the user explicitly opted into encrypted
  -- backup. Empty for everyone else.
  ('screenshots-originals', 'screenshots-originals', false, 26214400,
   array['image/jpeg', 'image/png', 'image/heic', 'image/webp']),
  -- Small thumbnails for list rendering.
  ('screenshots-thumbnails', 'screenshots-thumbnails', false, 1048576,
   array['image/jpeg', 'image/webp']),
  -- Voice context, capped at 15 seconds by the app and by size here.
  ('voice-notes', 'voice-notes', false, 2097152,
   array['audio/m4a', 'audio/mp4', 'audio/aac', 'audio/mpeg']),
  -- Generated export archives. Written by the export Edge Function.
  ('exports', 'exports', false, 524288000,
   array['application/zip', 'application/json'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------------

do $$
declare
  b text;
begin
  foreach b in array array[
    'screenshots-redacted',
    'screenshots-originals',
    'screenshots-thumbnails',
    'voice-notes',
    'exports'
  ]
  loop
    execute format($p$
      create policy %2$I on storage.objects
        for select to authenticated
        using (
          bucket_id = %1$L
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
    $p$, b, b || '_read_own');

    execute format($p$
      create policy %3$I on storage.objects
        for insert to authenticated
        with check (
          bucket_id = %1$L
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
    $p$, b, null, b || '_insert_own');

    execute format($p$
      create policy %4$I on storage.objects
        for update to authenticated
        using (
          bucket_id = %1$L
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
        with check (
          bucket_id = %1$L
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
    $p$, b, null, null, b || '_update_own');

    execute format($p$
      create policy %5$I on storage.objects
        for delete to authenticated
        using (
          bucket_id = %1$L
          and (storage.foldername(name))[1] = (select auth.uid())::text
        )
    $p$, b, null, null, null, b || '_delete_own');
  end loop;
end;
$$;

-- Unauthenticated callers get nothing from storage.
revoke all on storage.objects from anon;
revoke all on storage.buckets from anon;
