-- User-uploaded visual assets: locations, backgrounds, illustration triggers.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

create temp table ids (k text primary key, v uuid);
insert into ids values ('c1', public.save_character(null, '{"name":"Hikari"}'));
insert into backgrounds (owner_id, name, category, storage_path)
  values (auth.uid(), 'Rooftop', 'custom', 'a/backgrounds/1.png');
insert into ids select 'bg', id from backgrounds where name = 'Rooftop';
insert into illustrations (owner_id, name, storage_path) values (auth.uid(), 'Confession', 'a/illustrations/1.png');
insert into ids select 'ill', id from illustrations where name = 'Confession';
insert into ids values ('l1', gen_random_uuid()), ('l2', gen_random_uuid());

-- Character image metadata keys are validated
insert into character_images (character_id, owner_id, storage_path, category, expression, tags)
  values ((select v from ids where k='c1'), auth.uid(), 'a/c/1.png', 'expression', 'happy', '{smile}');
do $$ begin
  begin
    insert into character_images (character_id, owner_id, storage_path, expression)
      values ((select v from ids where k='c1'), auth.uid(), 'a/c/2.png', 'Not A Key!');
    assert false, 'bad expression key accepted';
  exception when check_violation then null; end;
end $$;

insert into ids select 's1', public.save_scenario(null, jsonb_build_object(
  'title', 'Academy',
  'cast', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1'))),
  'locations', jsonb_build_array(
    jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Rooftop', 'backgroundId', (select v from ids where k='bg'), 'isDefault', true),
    jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Library')),
  'illustrationLinks', jsonb_build_array(jsonb_build_object(
    'illustrationId', (select v from ids where k='ill'), 'trigger', 'character_interaction',
    'condition', 'Hikari confesses', 'characterIds', jsonb_build_array((select v from ids where k='c1')),
    'locationId', (select v from ids where k='l1'), 'chapter', 3))));

do $$ declare s uuid := (select v from ids where k='s1'); begin
  assert (select count(*) from scenario_locations where scenario_id = s) = 2, 'locations saved';
  assert (select background_id from scenario_locations where id = (select v from ids where k='l1')) = (select v from ids where k='bg'), 'background linked';
  assert (select is_default from scenario_locations where id = (select v from ids where k='l1')), 'default kept';
  assert (select chapter from scenario_illustrations where scenario_id = s) = 3, 'trigger saved';
end $$;

-- Re-save: switch default, drop one location; ids stay stable
select public.save_scenario((select v from ids where k='s1'), jsonb_build_object(
  'title', 'Academy',
  'locations', jsonb_build_array(
    jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Roof', 'backgroundId', (select v from ids where k='bg')),
    jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Library', 'isDefault', true))));
do $$ declare s uuid := (select v from ids where k='s1'); begin
  assert (select name from scenario_locations where id = (select v from ids where k='l1')) = 'Roof', 'location renamed in place';
  assert (select is_default from scenario_locations where id = (select v from ids where k='l2')), 'default moved';
  assert (select count(*) from scenario_illustrations where scenario_id = s) = 0, 'triggers replaced';
end $$;

-- Duplicate remaps location ids and keeps background links
insert into ids select 's2', public.duplicate_scenario((select v from ids where k='s1'));
do $$ declare s2 uuid := (select v from ids where k='s2'); begin
  assert (select count(*) from scenario_locations where scenario_id = s2) = 2, 'locations copied';
  assert not exists (select 1 from scenario_locations where scenario_id = s2 and id in (select v from ids where k in ('l1','l2'))), 'new ids';
  assert (select background_id from scenario_locations where scenario_id = s2 and name = 'Roof') = (select v from ids where k='bg'), 'bg kept';
end $$;

-- Deleting a background clears locations (does not delete them)
delete from backgrounds where id = (select v from ids where k='bg');
do $$ begin
  assert (select background_id from scenario_locations where id = (select v from ids where k='l1')) is null, 'set null';
end $$;

-- ---------------------------------------------------------------------------
-- Isolation: user B
-- ---------------------------------------------------------------------------
insert into backgrounds (owner_id, name, storage_path) values (auth.uid(), 'Cafe', 'a/backgrounds/2.png');
insert into ids select 'bgA', id from backgrounds where name = 'Cafe';
insert into ids select 'illA', id from illustrations where name = 'Confession';

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from backgrounds) = 0, 'B sees no backgrounds';
  assert (select count(*) from illustrations) = 0, 'B sees no illustrations';
  assert (select count(*) from scenario_locations) = 0, 'B sees no locations';
end $$;

-- B cannot attach A's background or illustration (composite FK rejects it)
do $$ begin
  begin
    perform public.save_scenario(null, jsonb_build_object('title', 'Steal',
      'locations', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', 'X',
        'backgroundId', (select v from ids where k='bgA')))));
    assert false, 'B used A background';
  exception when foreign_key_violation then null; end;
  begin
    perform public.save_scenario(null, jsonb_build_object('title', 'Steal',
      'illustrationLinks', jsonb_build_array(jsonb_build_object('illustrationId', (select v from ids where k='illA'),
        'condition', 'x'))));
    assert false, 'B used A illustration';
  exception when foreign_key_violation then null; end;
  -- B cannot hijack A's location id
  begin
    perform public.save_scenario(null, jsonb_build_object('title', 'Steal',
      'locations', jsonb_build_array(jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Mine'))));
    assert false, 'B took A location';
  exception when others then null; end;
end $$;

set role postgres;
do $$ begin
  assert (select name from scenario_locations where id = (select v from ids where k='l1')) = 'Roof', 'A location untouched';
end $$;

\echo 'Visual asset tests passed'

-- Display settings: character defaults, per-location overrides, dialogue theme
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into ids values ('c9', public.save_character(null, '{"name":"Rin","display":{"scale":140,"x":27,"y":5,"theme":"mint"}}'));
insert into ids values ('l9', gen_random_uuid());
insert into ids select 's9', public.save_scenario(null, jsonb_build_object(
  'title', 'Display', 'dialogueTheme', 'lavender',
  'cast', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c9'))),
  'locations', jsonb_build_array(jsonb_build_object('id', (select v from ids where k='l9'), 'name', 'Park',
    'characterDisplay', jsonb_build_object((select v from ids where k='c9')::text, jsonb_build_object('scale', 160))))));
insert into ids select 'c9b', public.duplicate_character((select v from ids where k='c9'));
insert into ids select 's9b', public.duplicate_scenario((select v from ids where k='s9'));
do $$ begin
  assert (select (display ->> 'scale')::int from characters where id = (select v from ids where k='c9')) = 140, 'character display saved';
  assert (select display ->> 'theme' from characters where id = (select v from ids where k='c9b')) = 'mint', 'display copied on duplicate';
  assert (select dialogue_theme from scenarios where id = (select v from ids where k='s9')) = 'lavender', 'theme saved';
  assert (select dialogue_theme from scenarios where id = (select v from ids where k='s9b')) = 'lavender', 'theme copied';
  assert (select (character_display -> (select v from ids where k='c9')::text ->> 'scale')::int
          from scenario_locations where scenario_id = (select v from ids where k='s9b')) = 160, 'override copied';
  -- Saving without the new keys keeps working (older clients) and falls back to empty
  perform public.save_character((select v from ids where k='c9'), '{"name":"Rin"}');
  assert (select display from characters where id = (select v from ids where k='c9')) = '{}'::jsonb, 'missing display = defaults';
end $$;
select 'Display settings tests passed';
