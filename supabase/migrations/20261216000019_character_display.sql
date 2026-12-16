-- Visual novel display settings.
--   * characters.display: default sprite scale / position, nameplate colour and
--     dialogue theme for a character ({} = app defaults).
--   * scenario_locations.character_display: per-scene overrides of sprite
--     scale / position, keyed by character id ({} = no overrides).
--   * scenarios.dialogue_theme: the story's default dialogue box theme
--     (null = app default).
-- Additive only: every existing row gets an empty value and keeps working.
-- The save / duplicate functions are redefined to carry the new values.

alter table public.characters
  add column if not exists display jsonb not null default '{}'::jsonb;
alter table public.characters drop constraint if exists characters_display_object;
alter table public.characters
  add constraint characters_display_object check (jsonb_typeof(display) = 'object');

alter table public.scenario_locations
  add column if not exists character_display jsonb not null default '{}'::jsonb;
alter table public.scenario_locations drop constraint if exists scenario_locations_character_display_object;
alter table public.scenario_locations
  add constraint scenario_locations_character_display_object check (jsonb_typeof(character_display) = 'object');

alter table public.scenarios
  add column if not exists dialogue_theme text;
alter table public.scenarios drop constraint if exists scenarios_dialogue_theme_len;
alter table public.scenarios
  add constraint scenarios_dialogue_theme_len check (dialogue_theme is null or char_length(dialogue_theme) <= 40);

-- ---------------------------------------------------------------------------
-- Characters: same as 20261216000003, plus display.
-- ---------------------------------------------------------------------------
create or replace function public.save_character(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_display jsonb := case when jsonb_typeof(p -> 'display') = 'object' then p -> 'display' else '{}'::jsonb end;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  if p_id is null then
    insert into characters (owner_id, name, age, gender, species, occupation, appearance,
                            identifying_details, tagline, folder, tags, display)
    values (v_uid, p ->> 'name', p ->> 'age', p ->> 'gender', p ->> 'species', p ->> 'occupation',
            coalesce(p ->> 'appearance', ''), coalesce(p ->> 'identifyingDetails', ''),
            coalesce(p ->> 'tagline', ''), p ->> 'folder', jsonb_text_array(p -> 'tags'), v_display)
    returning id into v_id;
  else
    update characters set
      name = p ->> 'name', age = p ->> 'age', gender = p ->> 'gender', species = p ->> 'species',
      occupation = p ->> 'occupation', appearance = coalesce(p ->> 'appearance', ''),
      identifying_details = coalesce(p ->> 'identifyingDetails', ''),
      tagline = coalesce(p ->> 'tagline', ''), folder = p ->> 'folder',
      tags = jsonb_text_array(p -> 'tags'),
      display = v_display
    where id = p_id and owner_id = v_uid
    returning id into v_id;
    if v_id is null then raise exception 'character not found' using errcode = 'P0002'; end if;
  end if;

  insert into character_profiles (character_id, owner_id, personality, background, behavior,
                                  default_relationship, extracted_visual_traits)
  values (v_id, v_uid, coalesce(p -> 'personality', '{}'), coalesce(p -> 'background', '{}'),
          coalesce(p -> 'behavior', '{}'), coalesce(p -> 'defaultRelationship', '{}'),
          coalesce(p -> 'extractedVisualTraits', '{}'))
  on conflict (character_id) do update set
    personality = excluded.personality, background = excluded.background, behavior = excluded.behavior,
    default_relationship = excluded.default_relationship,
    extracted_visual_traits = excluded.extracted_visual_traits;

  return v_id;
end $$;

create or replace function public.duplicate_character(p_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_new uuid;
begin
  insert into characters (owner_id, name, age, gender, species, occupation, appearance,
                          identifying_details, tagline, folder, tags, display)
  select owner_id, left(name || ' (copy)', 80), age, gender, species, occupation, appearance,
         identifying_details, tagline, folder, tags, display
  from characters where id = p_id and owner_id = v_uid
  returning id into v_new;
  if v_new is null then raise exception 'character not found' using errcode = 'P0002'; end if;

  insert into character_profiles (character_id, owner_id, personality, background, behavior,
                                  default_relationship, extracted_visual_traits)
  select v_new, owner_id, personality, background, behavior, default_relationship, extracted_visual_traits
  from character_profiles where character_id = p_id;
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Scenarios: same as 20261216000004, plus per-location character display and
-- the dialogue theme.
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
                                  character_display)
  select (l ->> 'id')::uuid, v_id, v_uid, l ->> 'name', coalesce(l ->> 'description', ''),
         nullif(l ->> 'backgroundId', '')::uuid, coalesce((l ->> 'isDefault')::boolean, false), ord::int,
         case when jsonb_typeof(l -> 'characterDisplay') = 'object' then l -> 'characterDisplay' else '{}'::jsonb end
  from jsonb_array_elements(coalesce(p -> 'locations', '[]')) with ordinality as t(l, ord)
  on conflict (id) do update set
    name = excluded.name, description = excluded.description, background_id = excluded.background_id,
    is_default = excluded.is_default, sort_order = excluded.sort_order,
    character_display = excluded.character_display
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
                                  character_display)
  select (v_map ->> l.id::text)::uuid, v_new, l.owner_id, l.name, l.description, l.background_id, l.is_default, l.sort_order,
         l.character_display
  from scenario_locations l where l.scenario_id = p_id;

  insert into scenario_illustrations (scenario_id, owner_id, illustration_id, trigger, condition, character_ids,
                                      chapter, location_id, play_once, sort_order)
  select v_new, i.owner_id, i.illustration_id, i.trigger, i.condition, i.character_ids, i.chapter,
         (v_map ->> i.location_id::text)::uuid, i.play_once, i.sort_order
  from scenario_illustrations i
  where i.scenario_id = p_id;

  return v_new;
end $$;
