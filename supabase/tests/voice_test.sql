-- Character voice clips: shape, size, ownership, cascade, isolation.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

create temp table ids (k text primary key, v uuid);
grant all on ids to public;

insert into characters (owner_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Kobato');
insert into ids select 'c', id from characters where name = 'Kobato';
insert into characters (owner_id, name) values ('00000000-0000-0000-0000-00000000000a', 'Aoi');
insert into ids select 'c2', id from characters where name = 'Aoi';

insert into audio_assets (name, category, storage_path, content_type, byte_size, duration_ms, content_hash, character_id, voice_emotion)
  values ('Kobato embarrassed 1', 'voice', '00000000-0000-0000-0000-00000000000a/audio/v1.ogg', 'audio/ogg', 20000, 1800, repeat('a', 64),
          (select v from ids where k='c'), 'embarrassed');
insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
  values ('Aoi normal 1', 'voice', '00000000-0000-0000-0000-00000000000a/audio/v2.ogg', 'audio/ogg', 20000, repeat('b', 64),
          (select v from ids where k='c2'), 'normal');
-- A library sound, as before.
insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
  values ('Theme', 'music', '00000000-0000-0000-0000-00000000000a/audio/m.mp3', 'audio/mpeg', 1000, repeat('c', 64));

do $$ begin
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash)
      values ('No character', 'voice', 'x/audio/1.ogg', 'audio/ogg', 10, repeat('d', 64));
    assert false, 'voice clip without a character accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id)
      values ('No emotion', 'voice', 'x/audio/2.ogg', 'audio/ogg', 10, repeat('d', 64), (select v from ids where k='c'));
    assert false, 'voice clip without an emotion accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
      values ('Music with a character', 'music', 'x/audio/3.ogg', 'audio/ogg', 10, repeat('d', 64), (select v from ids where k='c'), 'happy');
    assert false, 'library sound with a character accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
      values ('Bad emotion', 'voice', 'x/audio/4.ogg', 'audio/ogg', 10, repeat('d', 64), (select v from ids where k='c'), 'grumpy');
    assert false, 'unknown emotion accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
      values ('Huge bark', 'voice', 'x/audio/5.ogg', 'audio/ogg', 5242881, repeat('d', 64), (select v from ids where k='c'), 'happy');
    assert false, 'oversized voice clip accepted';
  exception when check_violation then null; end;
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
      values ('Ghost', 'voice', 'x/audio/6.ogg', 'audio/ogg', 10, repeat('d', 64), gen_random_uuid(), 'happy');
    assert false, 'clip for a missing character accepted';
  exception when foreign_key_violation then null; end;
end $$;

-- A line's manual voice choice lives in dialogue_messages.meta (no schema change needed).

-- Another user: sees nothing, can't attach clips to someone else's character.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from audio_assets) = 0, 'other user cannot read voice clips';
  begin
    insert into audio_assets (name, category, storage_path, content_type, byte_size, content_hash, character_id, voice_emotion)
      values ('Stolen voice', 'voice', '00000000-0000-0000-0000-00000000000b/audio/s.ogg', 'audio/ogg', 10, repeat('e', 64),
              (select v from ids where k='c'), 'happy');
    assert false, 'attached a clip to another user''s character';
  exception when foreign_key_violation then null; end;
end $$;

-- Deleting a character deletes its clips only.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
delete from characters where id = (select v from ids where k='c');
do $$ begin
  assert (select count(*) from audio_assets where category = 'voice') = 1, 'deleted character''s clips are gone, others stay';
  assert (select count(*) from audio_assets where category = 'music') = 1, 'library sounds untouched';
end $$;
select 'Voice tests passed';
