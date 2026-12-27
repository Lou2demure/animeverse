-- Migration 0029 removes saved replays and nothing else: the story a replay
-- came from, its lines and scripts stay as they were.
\set ON_ERROR_STOP on
do $$ begin
  assert to_regclass('public.story_recordings') is null, 'recordings table is gone';
  assert to_regclass('public.story_recording_frames') is null, 'frames table is gone';
end $$;

-- Again, this time with a saved replay in the database.
\ir ../migrations/20261217000022_playthrough_recordings.sql
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000d1');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
select public.save_character(null, '{"name":"Hikari"}') as ch \gset
select public.save_scenario(null, jsonb_build_object('title', 'Seiran', 'cast', jsonb_build_array(jsonb_build_object('characterId', :'ch')))) as sc \gset
select public.start_story(jsonb_build_object(
  'title', 'Seiran', 'locationId', null,
  'snapshot', jsonb_build_object('scenarioId', :'sc', 'protagonist', jsonb_build_object('name', 'Aoi')),
  'characters', '[]'::jsonb, 'relationships', '[]'::jsonb)) as st \gset
insert into story_scripts (scenario_id, title, format_version, content) values (:'sc', 'Written by hand', 1, '{"scenes":[]}');
insert into story_recordings (session_id, scenario_id, kind, format_version, title, header)
values (:'st', :'sc', 'live', 1, 'Seiran', '{"title":"Seiran"}') returning id as rec \gset
insert into story_recording_frames (recording_id, owner_id, turn, frame) values (:'rec', '00000000-0000-0000-0000-0000000000d1', 1, '{"turn":1}');
reset role;

create temp table before as
  select (select jsonb_agg(s) from story_sessions s) sessions, (select jsonb_agg(s) from story_scripts s) scripts,
         (select jsonb_agg(s) from scenarios s) scenarios, (select jsonb_agg(c) from characters c) characters;
\ir ../migrations/20261226000029_remove_saved_replays.sql
do $$ begin
  assert to_regclass('public.story_recordings') is null and to_regclass('public.story_recording_frames') is null, 'tables dropped with data in them';
  assert (select sessions is not null and scripts is not null and sessions = (select jsonb_agg(s) from story_sessions s) and scripts = (select jsonb_agg(s) from story_scripts s)
            and scenarios = (select jsonb_agg(s) from scenarios s) and characters = (select jsonb_agg(c) from characters c) from before), 'everything else is untouched';
end $$;
\echo remove_saved_replays_test ok
