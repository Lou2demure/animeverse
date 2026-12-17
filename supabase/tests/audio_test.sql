-- Audio library, scene audio on locations, and owner-only access.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

create temp table ids (k text primary key, v uuid);
grant all on ids to public;

insert into audio_assets (name, category, storage_path, content_type, byte_size, duration_ms, content_hash)
  values ('Night theme', 'music', '00000000-0000-0000-0000-00000000000a/audio/1.mp3', 'audio/mpeg', 1000, 90000, repeat('a', 64));
insert into ids select 'm', id from audio_assets where name = 'Night theme';
insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
  values ('Rain', 'ambience', '00000000-0000-0000-0000-00000000000a/audio/2.ogg', 'audio/ogg', 1000, repeat('b', 64));
insert into ids select 'r', id from audio_assets where name = 'Rain';

do $$ begin
  assert (select owner_id from audio_assets where name = 'Rain') = auth.uid(), 'owner defaults to the signed-in user';
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
      values ('Bad', 'voice', 'x/audio/3.mp3', 'audio/mpeg', 10, repeat('c', 64));
    assert false, 'unknown category accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
      values ('Too big', 'music', 'x/audio/4.mp3', 'audio/mpeg', 15728641, repeat('d', 64));
    assert false, 'oversized file accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
      values ('Image', 'music', 'x/audio/5.png', 'image/png', 10, repeat('e', 64));
    assert false, 'non-audio type accepted';
  exception when check_violation then null; end;
end $$;

-- Scene audio is saved, kept on re-save, and copied by duplicate.
insert into ids values ('l1', gen_random_uuid()), ('l2', gen_random_uuid());
insert into ids select 's1', public.save_scenario(null, jsonb_build_object(
  'title', 'Night walk',
  'locations', jsonb_build_array(
    jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Bedroom', 'isDefault', true,
      'audio', jsonb_build_object(
        'music', jsonb_build_object('mode', 'track', 'assetId', (select v from ids where k='m'), 'loop', true, 'volume', 0.8),
        'ambience', jsonb_build_array(jsonb_build_object('assetId', (select v from ids where k='r'), 'loop', true, 'volume', 0.5)))),
    jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Street'))));

do $$ begin
  assert (select audio -> 'music' ->> 'mode' from scenario_locations where id = (select v from ids where k='l1')) = 'track', 'music saved';
  assert jsonb_array_length((select audio -> 'ambience' from scenario_locations where id = (select v from ids where k='l1'))) = 1, 'ambience saved';
  assert (select audio from scenario_locations where id = (select v from ids where k='l2')) = '{}'::jsonb, 'no audio = empty object';
end $$;

-- Re-saving replaces each location's audio; a value that isn't an object is stored as {}.
select public.save_scenario((select v from ids where k='s1'), jsonb_build_object(
  'title', 'Night walk',
  'locations', jsonb_build_array(
    jsonb_build_object('id', (select v from ids where k='l1'), 'name', 'Bedroom', 'isDefault', true,
      'audio', jsonb_build_object('music', jsonb_build_object('mode', 'silence'))),
    jsonb_build_object('id', (select v from ids where k='l2'), 'name', 'Street', 'audio', 'not an object'))));
do $$ begin
  assert (select audio -> 'music' ->> 'mode' from scenario_locations where id = (select v from ids where k='l1')) = 'silence', 'music updated in place';
  assert (select audio from scenario_locations where id = (select v from ids where k='l2')) = '{}'::jsonb, 'bad audio value stored as {}';
end $$;

insert into ids select 's2', public.duplicate_scenario((select v from ids where k='s1'));
do $$ begin
  assert (select audio -> 'music' ->> 'mode' from scenario_locations
          where scenario_id = (select v from ids where k='s2') and name = 'Bedroom') = 'silence', 'duplicate copies scene audio';
  assert (select dialogue_theme is null from scenarios where id = (select v from ids where k='s2')), 'duplicate still works';
end $$;

-- Too much scene audio is refused.
do $$ begin
  begin
    update scenario_locations set audio = jsonb_build_object('junk', repeat('x', 9000)) where id = (select v from ids where k='l1');
    assert false, 'oversized scene audio accepted';
  exception when check_violation then null; end;
  begin
    update scenario_locations set audio = '[]'::jsonb where id = (select v from ids where k='l1');
    assert false, 'non-object scene audio accepted';
  exception when check_violation then null; end;
end $$;

-- Storage: own folder only.
insert into storage.objects (bucket_id, name) values ('audio-assets', '00000000-0000-0000-0000-00000000000a/audio/1.mp3');

-- Another user sees and changes nothing.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from audio_assets) = 0, 'other user cannot read audio';
  assert (select count(*) from storage.objects where bucket_id = 'audio-assets') = 0, 'other user cannot see audio files';
  update audio_assets set name = 'Hacked';
  delete from audio_assets;
end $$;
do $$ begin
  begin
    insert into audio_assets (owner_id, name, category, storage_path, content_type, byte_size, content_hash)
      values ('00000000-0000-0000-0000-00000000000a', 'Planted', 'music', 'x/audio/9.mp3', 'audio/mpeg', 10, repeat('f', 64));
    assert false, 'inserted a row for another user';
  exception when insufficient_privilege then null; end;
  begin
    insert into storage.objects (bucket_id, name) values ('audio-assets', '00000000-0000-0000-0000-00000000000a/audio/evil.mp3');
    assert false, 'uploaded into another user''s folder';
  exception when insufficient_privilege then null; end;
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from audio_assets) = 2, 'owner rows untouched';
  assert (select name from audio_assets where id = (select v from ids where k='m')) = 'Night theme', 'not renamed by another user';
end $$;
select 'Audio tests passed';
