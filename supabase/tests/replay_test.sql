-- Playthrough recordings: owner-only, one live recording per story, frames
-- upsert by turn, and a recording outlives its story and scenario.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';

create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;
insert into ids values ('c1', public.save_character(null, '{"name":"Hikari"}'));
insert into ids select 'sc', public.save_scenario(null, jsonb_build_object('title', 'Seiran',
  'cast', jsonb_build_array(jsonb_build_object('characterId', (select v from ids where k='c1')))));
insert into ids select 'st', public.start_story(jsonb_build_object(
  'title', 'Seiran', 'locationId', null,
  'snapshot', jsonb_build_object('scenarioId', (select v from ids where k='sc'), 'protagonist', jsonb_build_object('name', 'Aoi')),
  'characters', '[]'::jsonb, 'relationships', '[]'::jsonb));

insert into story_recordings (session_id, scenario_id, kind, status, format_version, title, header)
values ((select v from ids where k='st'), (select v from ids where k='sc'), 'live', 'recording', 1, 'Seiran', '{"title":"Seiran"}')
returning id as rec \gset
insert into story_recording_frames (recording_id, owner_id, turn, frame) values
  (:'rec', '00000000-0000-0000-0000-0000000000d1', 1, '{"turn":1}'),
  (:'rec', '00000000-0000-0000-0000-0000000000d1', 2, '{"turn":2}');
insert into story_recording_frames (recording_id, owner_id, turn, frame) values
  (:'rec', '00000000-0000-0000-0000-0000000000d1', 2, '{"turn":2,"v":2}')
  on conflict (recording_id, turn) do update set frame = excluded.frame;

do $$ begin
  assert (select count(*) from story_recording_frames) = 2, 'two frames';
  assert (select frame->>'v' from story_recording_frames where turn = 2) = '2', 'upsert by turn';
  begin
    insert into story_recordings (session_id, kind, format_version, title, header)
    values ((select v from ids where k='st'), 'live', 1, 'again', '{}');
    raise exception 'second live recording for one story was allowed';
  exception when unique_violation then null;
  end;
  -- a snapshot of the same story is fine
  insert into story_recordings (session_id, kind, status, format_version, title, header)
  values ((select v from ids where k='st'), 'snapshot', 'completed', 1, 'copy', '{}');
end $$;

-- Another user sees and changes nothing, and can't attach frames to it.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
do $$ begin
  assert (select count(*) from story_recordings) = 0, 'B sees no recordings';
  assert (select count(*) from story_recording_frames) = 0, 'B sees no frames';
end $$;
update story_recordings set title = 'hacked';
delete from story_recording_frames;
do $$ begin
  begin
    insert into story_recording_frames (recording_id, owner_id, turn, frame)
    values ((select id from story_recordings limit 1), '00000000-0000-0000-0000-0000000000d2', 3, '{}');
  exception when others then null;
  end;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  assert (select count(*) from story_recording_frames) = 2, 'frames intact';
  assert not exists (select 1 from story_recordings where title = 'hacked'), 'titles intact';
end $$;

-- Deleting the story and the scenario keeps the recording and its frames.
delete from story_sessions where id = (select v from ids where k='st');
delete from scenarios where id = (select v from ids where k='sc');
do $$ begin
  assert (select count(*) from story_recordings) = 2, 'recordings outlive the story';
  assert (select count(*) from story_recordings where session_id is null and scenario_id is null) = 2, 'links cleared';
  assert (select count(*) from story_recording_frames) = 2, 'frames kept';
end $$;
-- Deleting a recording deletes its frames.
delete from story_recordings where kind = 'live';
do $$ begin assert (select count(*) from story_recording_frames) = 0, 'frames cascade'; end $$;
reset role;
\echo replay_test ok
