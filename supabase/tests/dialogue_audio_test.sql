-- Dialogue audio: the new category, its shape, and which files stories still use (owner-only).
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';

insert into audio_assets (id, name, category, storage_path, content_type, byte_size, duration_ms, content_hash)
  values ('00000000-0000-0000-0000-00000000aa01', 'kobato greeting', 'dialogue', '00000000-0000-0000-0000-0000000000d1/audio/g.mp3', 'audio/mpeg', 40000, 2100, repeat('a', 64)),
         ('00000000-0000-0000-0000-00000000aa02', 'laugh', 'dialogue', '00000000-0000-0000-0000-0000000000d1/audio/l.ogg', 'audio/ogg', 9000, 700, repeat('b', 64)),
         ('00000000-0000-0000-0000-00000000aa03', 'unused', 'dialogue', '00000000-0000-0000-0000-0000000000d1/audio/u.ogg', 'audio/ogg', 9000, 700, repeat('c', 64));

insert into story_scripts (title, format_version, content) values ('One', 1,
  '{"scenes":[{"id":"s1","blocks":[
     {"id":"b1","type":"dialogue","text":"Good morning!","audio":{"assetId":"00000000-0000-0000-0000-00000000aa01","kind":"recording"}},
     {"id":"b2","type":"narration","text":"She laughs.","audio":{"assetId":"00000000-0000-0000-0000-00000000aa02","kind":"clip"}},
     {"id":"b3","type":"narration","text":"No audio."},
     {"id":"b4","type":"narration","text":"Broken","audio":{"assetId":"not-a-uuid","kind":"clip"}}]}]}');
-- The same file in a second story counts once.
insert into story_scripts (title, format_version, content) values ('Two', 1,
  '{"scenes":[{"id":"s1","blocks":[{"id":"b1","type":"player","text":"Hi","audio":{"assetId":"00000000-0000-0000-0000-00000000aa01","kind":"recording"}}]},{"id":"s2","blocks":"oops"}]}');

do $$ begin
  assert (select array_agg(x order by x) from public.dialogue_audio_in_use() x)
    = array['00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000aa02']::uuid[], 'files in use';
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, voice_emotion)
      values ('With emotion', 'dialogue', 'x/audio/e.ogg', 'audio/ogg', 10, repeat('d', 64), 'happy');
    raise exception 'dialogue audio with a voice emotion was allowed';
  exception when check_violation then null;
  end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
      values ('Odd', 'speech', 'x/audio/o.ogg', 'audio/ogg', 10, repeat('e', 64));
    raise exception 'an unknown category was allowed';
  exception when check_violation then null;
  end;
end $$;

-- Another user sees none of it, and their own (empty) list is empty.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d2';
do $$ begin
  assert (select count(*) from public.dialogue_audio_in_use()) = 0, 'B sees no files in use';
  assert (select count(*) from audio_assets) = 0, 'B sees no dialogue audio';
end $$;
delete from audio_assets;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000d1';
do $$ begin
  assert (select count(*) from audio_assets where category = 'dialogue') = 3, 'untouched by B';
end $$;

reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.dialogue_audio_in_use()', 'execute'), 'anon cannot call it';
end $$;
select 'Dialogue audio tests passed';
