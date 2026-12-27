-- Story thumbnails: optional, only a file under the owner's own folder, and
-- out of reach for other users.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000f1'), ('00000000-0000-0000-0000-0000000000f2');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
insert into story_scripts (title, format_version, content) values ('Mine', 1, '{"scenes":[]}');
do $$ begin
  assert (select thumbnail_path is null from story_scripts), 'no thumbnail by default';
  update story_scripts set thumbnail_path = '00000000-0000-0000-0000-0000000000f1/story-thumbnails/a.webp';
  assert (select revision from story_scripts) = 1, 'the script''s revision is untouched';
  begin
    update story_scripts set thumbnail_path = '00000000-0000-0000-0000-0000000000f2/story-thumbnails/a.webp';
    raise exception 'pointed at another user''s file';
  exception when check_violation then null;
  end;
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f2';
update story_scripts set thumbnail_path = null;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000f1';
do $$ begin
  assert (select thumbnail_path from story_scripts) like '%f1/story-thumbnails/a.webp', 'untouched by another user';
  update story_scripts set thumbnail_path = null;
  assert (select thumbnail_path is null from story_scripts), 'can be removed';
end $$;
reset role;
\echo story_thumbnails_test ok
