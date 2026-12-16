-- Phase 2 save/duplicate functions: correctness + isolation.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

create temp table ids (k text primary key, v uuid);

insert into ids values ('c1', public.save_character(null, '{"name":"Hikari","tags":["council","prez"],
  "personality":{"traits":["proud"]},"defaultRelationship":{"type":"rivals","notes":""}}'));
insert into ids values ('c2', public.save_character(null, '{"name":"Ren"}'));

do $$ begin
  assert (select tags from characters where id = (select v from ids where k='c1')) = '{council,prez}', 'tags saved';
  assert (select personality->'traits'->>0 from character_profiles where character_id = (select v from ids where k='c1')) = 'proud', 'profile saved';
end $$;

-- update
select public.save_character((select v from ids where k='c1'), '{"name":"Hikari Tsukishiro","tags":[]}');
do $$ begin
  assert (select name from characters where id = (select v from ids where k='c1')) = 'Hikari Tsukishiro', 'name updated';
  assert (select personality from character_profiles where character_id = (select v from ids where k='c1')) = '{}', 'profile replaced';
end $$;

-- scenario with protagonist, cast, relationships, facts
insert into ids select 's1', public.save_scenario(null, jsonb_build_object(
  'title', 'Academy Secrets', 'genres', '["Romance","Mystery"]'::jsonb, 'status', 'draft',
  'protagonist', '{"mode":"fictional","name":"Aoi","skills":["piano"]}'::jsonb,
  'cast', jsonb_build_array(
     jsonb_build_object('characterId', (select v from ids where k='c1'), 'role', 'main', 'relationshipToProtagonist', 'strangers'),
     jsonb_build_object('characterId', (select v from ids where k='c2'))),
  'npcRelationships', jsonb_build_array(jsonb_build_object('fromCharacterId', (select v from ids where k='c1'),
     'toCharacterId', (select v from ids where k='c2'), 'label', 'childhood friends')),
  'worldFacts', '[{"category":"location","title":"Rooftop","content":"Locked after 5pm"}]'::jsonb));

do $$ declare s uuid := (select v from ids where k='s1'); begin
  assert (select count(*) from scenario_characters where scenario_id = s) = 2, 'cast saved';
  assert (select sort_order from scenario_characters where scenario_id = s and role = 'main') = 1, 'order kept';
  assert (select count(*) from scenario_character_relationships where scenario_id = s) = 1, 'npc rel saved';
  assert (select count(*) from world_facts where scenario_id = s) = 1, 'facts saved';
  assert (select p.name from scenarios sc join protagonists p on p.id = sc.protagonist_id where sc.id = s) = 'Aoi', 'protagonist saved';
end $$;

-- update: shrink cast, change protagonist in place
select public.save_scenario((select v from ids where k='s1'), jsonb_build_object(
  'title', 'Academy Secrets', 'protagonist', '{"mode":"self","name":"Louis"}'::jsonb,
  'cast', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1')))));
do $$ declare s uuid := (select v from ids where k='s1'); begin
  assert (select count(*) from scenario_characters where scenario_id = s) = 1, 'cast replaced';
  assert (select count(*) from scenario_character_relationships where scenario_id = s) = 0, 'rels replaced';
  assert (select count(*) from protagonists) = 1, 'protagonist updated in place';
  assert (select mode::text from protagonists) = 'self', 'mode updated';
end $$;

-- duplicate
insert into ids select 's2', public.duplicate_scenario((select v from ids where k='s1'));
insert into ids select 'c3', public.duplicate_character((select v from ids where k='c1'));
do $$ begin
  assert (select title from scenarios where id = (select v from ids where k='s2')) = 'Academy Secrets (copy)', 'dup title';
  assert (select count(*) from scenario_characters where scenario_id = (select v from ids where k='s2')) = 1, 'dup cast';
  assert (select count(*) from protagonists) = 2, 'dup protagonist is separate';
  assert (select count(*) from character_profiles where character_id = (select v from ids where k='c3')) = 1, 'dup profile';
end $$;

-- removing the protagonist deletes it; deleting a scenario deletes its protagonist
select public.save_scenario((select v from ids where k='s1'), '{"title":"Academy Secrets","protagonist":null}');
delete from scenarios where id = (select v from ids where k='s2');
do $$ begin
  assert (select count(*) from protagonists) = 0, 'owned protagonists cleaned up';
end $$;

-- Bob cannot read, update or duplicate Alice's content, or cast her characters
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  begin
    perform public.save_character((select v from ids where k='c1'), '{"name":"hacked"}');
    raise exception 'expected not found';
  exception when no_data_found then null;
  end;
  begin
    perform public.save_scenario((select v from ids where k='s1'), '{"title":"hacked"}');
    raise exception 'expected not found';
  exception when no_data_found then null;
  end;
  begin
    perform public.duplicate_scenario((select v from ids where k='s1'));
    raise exception 'expected not found';
  exception when no_data_found then null;
  end;
  begin
    perform public.save_scenario(null, jsonb_build_object('title', 'Bob', 'cast',
      jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1')))));
    raise exception 'expected FK violation';
  exception when foreign_key_violation then null;
  end;
end $$;

reset role;
do $$ begin
  assert (select name from characters where id = (select v from ids where k='c1')) = 'Hikari Tsukishiro', 'unchanged';
  assert (select count(*) from scenarios where owner_id = '00000000-0000-0000-0000-00000000000b') = 0, 'failed save rolled back';
end $$;
\echo 'Authoring function tests passed'
