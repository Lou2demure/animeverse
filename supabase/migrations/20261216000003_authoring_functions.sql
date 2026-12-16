-- Phase 2: atomic save / duplicate functions for characters and scenarios.
-- SECURITY INVOKER: they run with the caller's privileges, so every
-- statement is still subject to RLS. They only exist so multi-table saves
-- happen in a single transaction.

alter table public.protagonists add column if not exists scenario_owned boolean not null default true;

create or replace function public.jsonb_text_array(j jsonb)
returns text[] language sql immutable as $$
  select coalesce(array(select jsonb_array_elements_text(coalesce(j, '[]'::jsonb))), '{}'::text[])
$$;

-- ---------------------------------------------------------------------------
-- Characters
-- ---------------------------------------------------------------------------
create or replace function public.save_character(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  if p_id is null then
    insert into characters (owner_id, name, age, gender, species, occupation, appearance,
                            identifying_details, tagline, folder, tags)
    values (v_uid, p ->> 'name', p ->> 'age', p ->> 'gender', p ->> 'species', p ->> 'occupation',
            coalesce(p ->> 'appearance', ''), coalesce(p ->> 'identifyingDetails', ''),
            coalesce(p ->> 'tagline', ''), p ->> 'folder', jsonb_text_array(p -> 'tags'))
    returning id into v_id;
  else
    update characters set
      name = p ->> 'name', age = p ->> 'age', gender = p ->> 'gender', species = p ->> 'species',
      occupation = p ->> 'occupation', appearance = coalesce(p ->> 'appearance', ''),
      identifying_details = coalesce(p ->> 'identifyingDetails', ''),
      tagline = coalesce(p ->> 'tagline', ''), folder = p ->> 'folder',
      tags = jsonb_text_array(p -> 'tags')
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

-- Copies a character and its profile (image files are copied by the app).
create or replace function public.duplicate_character(p_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_new uuid;
begin
  insert into characters (owner_id, name, age, gender, species, occupation, appearance,
                          identifying_details, tagline, folder, tags)
  select owner_id, left(name || ' (copy)', 80), age, gender, species, occupation, appearance,
         identifying_details, tagline, folder, tags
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
-- Scenarios (scenario + protagonist + cast + NPC relationships + world facts)
-- ---------------------------------------------------------------------------
create or replace function public.save_scenario(p_id uuid, p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_prot uuid;
  v_pj jsonb := p -> 'protagonist';
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;

  if p_id is not null then
    select protagonist_id into v_prot from scenarios where id = p_id and owner_id = v_uid for update;
    if not found then raise exception 'scenario not found' using errcode = 'P0002'; end if;
  end if;

  -- Protagonist (owned by this scenario)
  if v_pj is null or jsonb_typeof(v_pj) = 'null' then
    if v_prot is not null then
      update scenarios set protagonist_id = null where id = p_id;
      delete from protagonists where id = v_prot and owner_id = v_uid and scenario_owned;
      v_prot := null;
    end if;
  elsif v_prot is null then
    insert into protagonists (owner_id, mode, name, age, pronouns, appearance, personality, backstory,
                              skills, abilities, details)
    values (v_uid, (v_pj ->> 'mode')::protagonist_mode, v_pj ->> 'name', v_pj ->> 'age', v_pj ->> 'pronouns',
            coalesce(v_pj ->> 'appearance', ''), coalesce(v_pj ->> 'personality', ''),
            coalesce(v_pj ->> 'backstory', ''), jsonb_text_array(v_pj -> 'skills'),
            jsonb_text_array(v_pj -> 'abilities'),
            jsonb_build_object('otherDetails', coalesce(v_pj ->> 'otherDetails', '')))
    returning id into v_prot;
  else
    update protagonists set
      mode = (v_pj ->> 'mode')::protagonist_mode, name = v_pj ->> 'name', age = v_pj ->> 'age',
      pronouns = v_pj ->> 'pronouns', appearance = coalesce(v_pj ->> 'appearance', ''),
      personality = coalesce(v_pj ->> 'personality', ''), backstory = coalesce(v_pj ->> 'backstory', ''),
      skills = jsonb_text_array(v_pj -> 'skills'), abilities = jsonb_text_array(v_pj -> 'abilities'),
      details = jsonb_build_object('otherDetails', coalesce(v_pj ->> 'otherDetails', ''))
    where id = v_prot and owner_id = v_uid;
  end if;

  if p_id is null then
    insert into scenarios (owner_id, title, description, setting, world_building, premise, opening_situation,
                           initial_conflict, tone, pacing, genres, custom_genres, builder_mode, status, protagonist_id)
    values (v_uid, p ->> 'title', coalesce(p ->> 'description', ''), coalesce(p ->> 'setting', ''),
            coalesce(p ->> 'worldBuilding', ''), coalesce(p ->> 'premise', ''),
            coalesce(p ->> 'openingSituation', ''), coalesce(p ->> 'initialConflict', ''),
            coalesce(p ->> 'tone', ''), coalesce(p ->> 'pacing', 'balanced'),
            jsonb_text_array(p -> 'genres'), jsonb_text_array(p -> 'customGenres'),
            coalesce(p ->> 'builderMode', 'guided'), coalesce(p ->> 'status', 'draft')::scenario_status, v_prot)
    returning id into v_id;
  else
    update scenarios set
      title = p ->> 'title', description = coalesce(p ->> 'description', ''),
      setting = coalesce(p ->> 'setting', ''), world_building = coalesce(p ->> 'worldBuilding', ''),
      premise = coalesce(p ->> 'premise', ''), opening_situation = coalesce(p ->> 'openingSituation', ''),
      initial_conflict = coalesce(p ->> 'initialConflict', ''), tone = coalesce(p ->> 'tone', ''),
      pacing = coalesce(p ->> 'pacing', 'balanced'), genres = jsonb_text_array(p -> 'genres'),
      custom_genres = jsonb_text_array(p -> 'customGenres'),
      builder_mode = coalesce(p ->> 'builderMode', 'guided'),
      status = coalesce(p ->> 'status', 'draft')::scenario_status, protagonist_id = v_prot
    where id = p_id
    returning id into v_id;
  end if;

  -- Replace cast, NPC relationships and scenario world facts
  delete from scenario_character_relationships where scenario_id = v_id;
  delete from scenario_characters where scenario_id = v_id;
  delete from world_facts where scenario_id = v_id;

  insert into scenario_characters (scenario_id, character_id, owner_id, role, relationship_to_protagonist,
                                   relationship_notes, present_at_start, sort_order)
  select v_id, (c ->> 'characterId')::uuid, v_uid, coalesce(c ->> 'role', 'supporting'),
         coalesce(c ->> 'relationshipToProtagonist', 'strangers'), coalesce(c ->> 'relationshipNotes', ''),
         coalesce((c ->> 'presentAtStart')::boolean, true), ord::int
  from jsonb_array_elements(coalesce(p -> 'cast', '[]')) with ordinality as t(c, ord);

  insert into scenario_character_relationships (scenario_id, owner_id, from_character_id, to_character_id,
                                                label, description)
  select v_id, v_uid, (r ->> 'fromCharacterId')::uuid, (r ->> 'toCharacterId')::uuid,
         coalesce(r ->> 'label', ''), coalesce(r ->> 'description', '')
  from jsonb_array_elements(coalesce(p -> 'npcRelationships', '[]')) as t(r);

  insert into world_facts (owner_id, scenario_id, category, title, content)
  select v_uid, v_id, coalesce(f ->> 'category', 'lore'), f ->> 'title', f ->> 'content'
  from jsonb_array_elements(coalesce(p -> 'worldFacts', '[]')) as t(f);

  return v_id;
end $$;

create or replace function public.duplicate_scenario(p_id uuid)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_src scenarios%rowtype;
  v_prot uuid;
  v_new uuid;
begin
  select * into v_src from scenarios where id = p_id and owner_id = v_uid;
  if not found then raise exception 'scenario not found' using errcode = 'P0002'; end if;

  if v_src.protagonist_id is not null then
    insert into protagonists (owner_id, mode, name, age, pronouns, appearance, personality, backstory,
                              skills, abilities, details, reference_image_paths)
    select owner_id, mode, name, age, pronouns, appearance, personality, backstory, skills, abilities,
           details, reference_image_paths
    from protagonists where id = v_src.protagonist_id
    returning id into v_prot;
  end if;

  insert into scenarios (owner_id, title, description, setting, world_building, premise, opening_situation,
                         initial_conflict, tone, pacing, genres, custom_genres, content_settings,
                         builder_mode, status, protagonist_id)
  values (v_uid, left(v_src.title || ' (copy)', 120), v_src.description, v_src.setting, v_src.world_building,
          v_src.premise, v_src.opening_situation, v_src.initial_conflict, v_src.tone, v_src.pacing,
          v_src.genres, v_src.custom_genres, v_src.content_settings, v_src.builder_mode, 'draft', v_prot)
  returning id into v_new;

  insert into scenario_characters (scenario_id, character_id, owner_id, role, relationship_to_protagonist,
                                   relationship_notes, initial_relationship, present_at_start, sort_order)
  select v_new, character_id, owner_id, role, relationship_to_protagonist, relationship_notes,
         initial_relationship, present_at_start, sort_order
  from scenario_characters where scenario_id = p_id;

  insert into scenario_character_relationships (scenario_id, owner_id, from_character_id, to_character_id,
                                                label, description, initial_values)
  select v_new, owner_id, from_character_id, to_character_id, label, description, initial_values
  from scenario_character_relationships where scenario_id = p_id;

  insert into world_facts (owner_id, scenario_id, category, title, content)
  select owner_id, v_new, category, title, content
  from world_facts where scenario_id = p_id and is_active;

  return v_new;
end $$;

-- Deleting a scenario also removes the protagonist it owns.
create or replace function public.delete_scenario_protagonist()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if old.protagonist_id is not null then
    delete from protagonists where id = old.protagonist_id and scenario_owned;
  end if;
  return old;
end $$;

create trigger scenarios_delete_protagonist after delete on public.scenarios
  for each row execute function public.delete_scenario_protagonist();

grant execute on function public.save_character(uuid, jsonb), public.duplicate_character(uuid),
  public.save_scenario(uuid, jsonb), public.duplicate_scenario(uuid), public.jsonb_text_array(jsonb)
  to authenticated;
