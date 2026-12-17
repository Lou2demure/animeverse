-- =============================================================================
-- Audio: the user's own music and sound effects, and what each scene plays.
--
--   audio-assets (bucket)        private files, <user_id>/audio/<file>
--   audio_assets                 the audio library (music, interface sounds,
--                                environmental sounds)
--   scenario_locations.audio     per-scene music and environmental sounds
--                                ({} = no audio: whatever plays keeps playing)
--
-- Player preferences (volumes, mute, interface sound choices) live in
-- profiles.settings.audio (jsonb, already there), so they need no change here.
--
-- Additive only: existing rows get '{}' and behave exactly as before.
-- save_scenario / duplicate_scenario are redefined (same as 0019, plus audio).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Storage: a separate private bucket so the image buckets stay unchanged.
-- 15 MB per file (Supabase's free plan allows up to 50 MB).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('audio-assets', 'audio-assets', false, 15728640,
        array['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave',
              'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/aac'])
on conflict (id) do nothing;

create policy "owner can read own audio" on storage.objects for select to authenticated
  using (bucket_id = 'audio-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can upload own audio" on storage.objects for insert to authenticated
  with check (bucket_id = 'audio-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can update own audio" on storage.objects for update to authenticated
  using (bucket_id = 'audio-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can delete own audio" on storage.objects for delete to authenticated
  using (bucket_id = 'audio-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- The audio library
-- ---------------------------------------------------------------------------
create table public.audio_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  category text not null default 'music' check (category in ('music', 'ui', 'ambience')),
  tags text[] not null default '{}',
  storage_path text not null check (char_length(storage_path) <= 300),
  content_type text not null check (content_type like 'audio/%'),
  byte_size int not null check (byte_size between 1 and 15728640),
  duration_ms int check (duration_ms between 0 and 1800000),
  -- sha-256 of the file, so the same file is never stored twice.
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index audio_assets_owner_idx on public.audio_assets (owner_id, category, updated_at desc);
create index audio_assets_hash_idx on public.audio_assets (owner_id, content_hash);
create trigger audio_assets_updated_at before update on public.audio_assets
  for each row execute function public.set_updated_at();

alter table public.audio_assets enable row level security;
create policy audio_assets_owner_all on public.audio_assets for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.audio_assets to authenticated;

-- ---------------------------------------------------------------------------
-- Scene audio. Asset ids inside are checked by the app; a deleted file is
-- simply skipped when the scene plays.
-- ---------------------------------------------------------------------------
alter table public.scenario_locations
  add column if not exists audio jsonb not null default '{}'::jsonb;
alter table public.scenario_locations drop constraint if exists scenario_locations_audio_object;
alter table public.scenario_locations
  add constraint scenario_locations_audio_object check (jsonb_typeof(audio) = 'object' and octet_length(audio::text) <= 8000);

-- ---------------------------------------------------------------------------
-- Scenarios: same as 20261216000019, plus scenario_locations.audio.
-- ---------------------------------------------------------------------------
create or replace function public.save_scenario(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_loc_ids uuid[];
begin
  v_id := save_scenario_core(p_id, p);

  update scenarios set dialogue_theme = nullif(p ->> 'dialogueTheme', '') where id = v_id;

  select coalesce(array_agg((l ->> 'id')::uuid), '{}') into v_loc_ids
  from jsonb_array_elements(coalesce(p -> 'locations', '[]')) as t(l);

  -- Triggers first (they may point at locations being removed).
  delete from scenario_illustrations where scenario_id = v_id;
  delete from scenario_locations where scenario_id = v_id and not (id = any (v_loc_ids));

  -- Upsert locations, keeping their ids stable (scenes reference them).
  -- Clear the default flag first so the unique "one default" index holds.
  update scenario_locations set is_default = false where scenario_id = v_id and is_default;
  insert into scenario_locations (id, scenario_id, owner_id, name, description, background_id, is_default, sort_order,
                                  character_display, audio)
  select (l ->> 'id')::uuid, v_id, v_uid, l ->> 'name', coalesce(l ->> 'description', ''),
         nullif(l ->> 'backgroundId', '')::uuid, coalesce((l ->> 'isDefault')::boolean, false), ord::int,
         case when jsonb_typeof(l -> 'characterDisplay') = 'object' then l -> 'characterDisplay' else '{}'::jsonb end,
         case when jsonb_typeof(l -> 'audio') = 'object' then l -> 'audio' else '{}'::jsonb end
  from jsonb_array_elements(coalesce(p -> 'locations', '[]')) with ordinality as t(l, ord)
  on conflict (id) do update set
    name = excluded.name, description = excluded.description, background_id = excluded.background_id,
    is_default = excluded.is_default, sort_order = excluded.sort_order,
    character_display = excluded.character_display, audio = excluded.audio
  where scenario_locations.scenario_id = v_id;

  -- A location id that belongs to another scenario is rejected, not moved.
  if (select count(*) from scenario_locations where scenario_id = v_id) <> coalesce(array_length(v_loc_ids, 1), 0) then
    raise exception 'location not found' using errcode = 'P0002';
  end if;

  insert into scenario_illustrations (scenario_id, owner_id, illustration_id, trigger, condition, character_ids,
                                      chapter, location_id, play_once, sort_order)
  select v_id, v_uid, (i ->> 'illustrationId')::uuid, coalesce(i ->> 'trigger', 'story_event'), i ->> 'condition',
         coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(i -> 'characterIds') as x), '{}'),
         nullif(i ->> 'chapter', '')::int, nullif(i ->> 'locationId', '')::uuid,
         coalesce((i ->> 'playOnce')::boolean, true), ord::int
  from jsonb_array_elements(coalesce(p -> 'illustrationLinks', '[]')) with ordinality as t(i, ord);

  return v_id;
end $$;

create or replace function public.duplicate_scenario(p_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_new uuid;
  v_map jsonb;
begin
  v_new := duplicate_scenario_core(p_id);

  update scenarios set dialogue_theme = (select s.dialogue_theme from scenarios s where s.id = p_id) where id = v_new;

  -- Location ids are primary keys, so the copy gets new ones.
  select coalesce(jsonb_object_agg(id::text, gen_random_uuid()), '{}') into v_map
  from scenario_locations where scenario_id = p_id;

  insert into scenario_locations (id, scenario_id, owner_id, name, description, background_id, is_default, sort_order,
                                  character_display, audio)
  select (v_map ->> l.id::text)::uuid, v_new, l.owner_id, l.name, l.description, l.background_id, l.is_default, l.sort_order,
         l.character_display, l.audio
  from scenario_locations l where l.scenario_id = p_id;

  insert into scenario_illustrations (scenario_id, owner_id, illustration_id, trigger, condition, character_ids,
                                      chapter, location_id, play_once, sort_order)
  select v_new, i.owner_id, i.illustration_id, i.trigger, i.condition, i.character_ids, i.chapter,
         (v_map ->> i.location_id::text)::uuid, i.play_once, i.sort_order
  from scenario_illustrations i
  where i.scenario_id = p_id;

  return v_new;
end $$;
