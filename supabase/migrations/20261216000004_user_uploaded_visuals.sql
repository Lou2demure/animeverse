-- =============================================================================
-- User-uploaded visual assets.
--
-- The platform never generates images. All artwork (character portraits,
-- expressions, poses, outfits, backgrounds, cinematic illustrations) is
-- uploaded by the user; the database stores metadata and relationships, and
-- Supabase Storage stores the files.
--
-- This replaces the AI-generation oriented `visual_assets` table from the
-- foundation migration.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Remove the image-generation model
-- ---------------------------------------------------------------------------
alter table public.scenes drop column if exists background_asset_id;
alter table public.scenarios drop column if exists cover_asset_id;
alter table public.save_checkpoints drop column if exists thumbnail_asset_id;
drop table if exists public.visual_assets;
drop type if exists public.asset_kind;
drop type if exists public.asset_status;

-- ---------------------------------------------------------------------------
-- Character images: expressions, poses, outfits, tags, file info
-- ---------------------------------------------------------------------------
alter table public.character_images
  add column expression text check (expression ~ '^[a-z0-9_]{1,40}$'),
  add column pose text check (pose ~ '^[a-z0-9_]{1,40}$'),
  add column outfit text check (outfit ~ '^[a-z0-9_]{1,40}$'),
  add column tags text[] not null default '{}',
  add column thumbnail_path text,
  add column content_type text,
  add column byte_size int,
  add column has_alpha boolean not null default false,
  add column updated_at timestamptz not null default now();
create trigger character_images_updated_at before update on public.character_images
  for each row execute function public.set_updated_at();
create index character_images_expression_idx on public.character_images (character_id, expression)
  where expression is not null;

-- ---------------------------------------------------------------------------
-- Background library (reusable across scenarios)
-- ---------------------------------------------------------------------------
create table public.backgrounds (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  category text not null default 'custom'
    check (category in ('classroom', 'bedroom', 'cafe', 'street', 'park', 'fantasy', 'custom')),
  time_of_day text not null default 'any' check (time_of_day in ('any', 'day', 'evening', 'night')),
  tags text[] not null default '{}',
  storage_path text not null,
  thumbnail_path text,
  width int,
  height int,
  content_type text,
  byte_size int,
  has_alpha boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index backgrounds_owner_idx on public.backgrounds (owner_id, updated_at desc);
create trigger backgrounds_updated_at before update on public.backgrounds
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Cinematic illustration library
-- ---------------------------------------------------------------------------
create table public.illustrations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  tags text[] not null default '{}',
  -- Characters who appear in it. Kept as an array (hint for the story engine).
  character_ids uuid[] not null default '{}',
  storage_path text not null,
  thumbnail_path text,
  width int,
  height int,
  content_type text,
  byte_size int,
  has_alpha boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);
create index illustrations_owner_idx on public.illustrations (owner_id, updated_at desc);
create trigger illustrations_updated_at before update on public.illustrations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Scenario locations (each can show one background)
-- ---------------------------------------------------------------------------
create table public.scenario_locations (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null,
  owner_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  background_id uuid,
  is_default boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (id, owner_id),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete cascade,
  -- Composite key: a location can only use the same owner's background.
  foreign key (background_id, owner_id) references public.backgrounds (id, owner_id) on delete set null (background_id)
);
create index scenario_locations_scenario_idx on public.scenario_locations (scenario_id, sort_order);
create unique index scenario_locations_one_default on public.scenario_locations (scenario_id) where is_default;

-- ---------------------------------------------------------------------------
-- Illustration triggers within a scenario
-- ---------------------------------------------------------------------------
create table public.scenario_illustrations (
  id uuid primary key default gen_random_uuid(),
  scenario_id uuid not null,
  owner_id uuid not null,
  illustration_id uuid not null,
  trigger text not null default 'story_event'
    check (trigger in ('story_event', 'scene', 'chapter_milestone', 'character_interaction', 'decision', 'custom')),
  condition text not null check (char_length(condition) between 1 and 1000),
  character_ids uuid[] not null default '{}',
  chapter int check (chapter between 1 and 999),
  location_id uuid,
  play_once boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  foreign key (scenario_id, owner_id) references public.scenarios (id, owner_id) on delete cascade,
  foreign key (illustration_id, owner_id) references public.illustrations (id, owner_id) on delete cascade,
  foreign key (location_id, owner_id) references public.scenario_locations (id, owner_id) on delete set null (location_id)
);
create index scenario_illustrations_scenario_idx on public.scenario_illustrations (scenario_id, sort_order);

-- Scenes record which uploaded background was shown.
alter table public.scenes
  add column location_id uuid references public.scenario_locations (id) on delete set null,
  add column background_id uuid references public.backgrounds (id) on delete set null;

-- RLS: owner-only, same as every other user-content table.
do $$
declare t text;
begin
  foreach t in array array['backgrounds', 'illustrations', 'scenario_locations', 'scenario_illustrations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))',
      t || '_owner_all', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario save / duplicate now include locations and illustration triggers.
-- The Phase 2 functions are kept (renamed) and wrapped, so it is still one
-- transaction per save.
-- ---------------------------------------------------------------------------
alter function public.save_scenario(uuid, jsonb) rename to save_scenario_core;
alter function public.duplicate_scenario(uuid) rename to duplicate_scenario_core;

create or replace function public.save_scenario(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_loc_ids uuid[];
begin
  v_id := save_scenario_core(p_id, p);

  select coalesce(array_agg((l ->> 'id')::uuid), '{}') into v_loc_ids
  from jsonb_array_elements(coalesce(p -> 'locations', '[]')) as t(l);

  -- Triggers first (they may point at locations being removed).
  delete from scenario_illustrations where scenario_id = v_id;
  delete from scenario_locations where scenario_id = v_id and not (id = any (v_loc_ids));

  -- Upsert locations, keeping their ids stable (scenes reference them).
  -- Clear the default flag first so the unique "one default" index holds.
  update scenario_locations set is_default = false where scenario_id = v_id and is_default;
  insert into scenario_locations (id, scenario_id, owner_id, name, description, background_id, is_default, sort_order)
  select (l ->> 'id')::uuid, v_id, v_uid, l ->> 'name', coalesce(l ->> 'description', ''),
         nullif(l ->> 'backgroundId', '')::uuid, coalesce((l ->> 'isDefault')::boolean, false), ord::int
  from jsonb_array_elements(coalesce(p -> 'locations', '[]')) with ordinality as t(l, ord)
  on conflict (id) do update set
    name = excluded.name, description = excluded.description, background_id = excluded.background_id,
    is_default = excluded.is_default, sort_order = excluded.sort_order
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

  -- Location ids are primary keys, so the copy gets new ones.
  select coalesce(jsonb_object_agg(id::text, gen_random_uuid()), '{}') into v_map
  from scenario_locations where scenario_id = p_id;

  insert into scenario_locations (id, scenario_id, owner_id, name, description, background_id, is_default, sort_order)
  select (v_map ->> l.id::text)::uuid, v_new, l.owner_id, l.name, l.description, l.background_id, l.is_default, l.sort_order
  from scenario_locations l where l.scenario_id = p_id;

  insert into scenario_illustrations (scenario_id, owner_id, illustration_id, trigger, condition, character_ids,
                                      chapter, location_id, play_once, sort_order)
  select v_new, i.owner_id, i.illustration_id, i.trigger, i.condition, i.character_ids, i.chapter,
         (v_map ->> i.location_id::text)::uuid, i.play_once, i.sort_order
  from scenario_illustrations i
  where i.scenario_id = p_id;

  return v_new;
end $$;

revoke execute on function public.save_scenario_core(uuid, jsonb), public.duplicate_scenario_core(uuid) from public;
grant execute on function public.save_scenario_core(uuid, jsonb), public.duplicate_scenario_core(uuid),
  public.save_scenario(uuid, jsonb), public.duplicate_scenario(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: one private bucket for backgrounds and illustrations.
--   character-images/<user_id>/<character_id>/<file>
--   scene-assets/<user_id>/backgrounds/<file>
--   scene-assets/<user_id>/illustrations/<file>
-- ---------------------------------------------------------------------------
drop policy if exists "owner can read own files" on storage.objects;
drop policy if exists "owner can upload own files" on storage.objects;
drop policy if exists "owner can update own files" on storage.objects;
drop policy if exists "owner can delete own files" on storage.objects;

-- Hosted Supabase blocks direct deletes from storage tables
-- (storage.protect_delete), so removing the unused bucket is best effort:
-- if it is refused, the empty bucket simply stays (no policy grants access).
do $$
begin
  delete from storage.buckets where id = 'generated-assets'
    and not exists (select 1 from storage.objects where bucket_id = 'generated-assets');
exception when insufficient_privilege or raise_exception then
  raise notice 'kept the unused generated-assets bucket: %', sqlerrm;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('scene-assets', 'scene-assets', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;
update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
where id = 'character-images';

create policy "owner can read own files" on storage.objects for select to authenticated
  using (bucket_id in ('character-images', 'scene-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can upload own files" on storage.objects for insert to authenticated
  with check (bucket_id in ('character-images', 'scene-assets')
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can update own files" on storage.objects for update to authenticated
  using (bucket_id in ('character-images', 'scene-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "owner can delete own files" on storage.objects for delete to authenticated
  using (bucket_id in ('character-images', 'scene-assets')
         and (storage.foldername(name))[1] = (select auth.uid())::text);
