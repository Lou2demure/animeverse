-- Private storage buckets. Object paths always start with the owner's user id:
--   character-images/<user_id>/<character_id>/<file>
--   generated-assets/<user_id>/<kind>/<file>
-- so users can only touch files under their own folder.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('character-images', 'character-images', false, 10485760,
    array['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  ('generated-assets', 'generated-assets', false, 20971520,
    array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
on conflict (id) do nothing;

create policy "owner can read own files" on storage.objects for select to authenticated
  using (bucket_id in ('character-images', 'generated-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "owner can upload own files" on storage.objects for insert to authenticated
  with check (bucket_id in ('character-images', 'generated-assets')
              and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "owner can update own files" on storage.objects for update to authenticated
  using (bucket_id in ('character-images', 'generated-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "owner can delete own files" on storage.objects for delete to authenticated
  using (bucket_id in ('character-images', 'generated-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);
