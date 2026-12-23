-- Story scripts: owner-only, revision-guarded saves, only the owner's own
-- scenario can be linked, and a story outlives its scenario.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;
insert into ids select 'sc', public.save_scenario(null, '{"title":"Seiran"}');
insert into story_scripts (scenario_id, title, format_version, content)
  values ((select v from ids where k='sc'), 'My story', 1, '{"scenes":[{"id":"a","blocks":[]}]}')
  returning id as script \gset
insert into ids values ('st', :'script');

do $$ declare n int; begin
  assert (select player_name || revision from story_scripts) = 'You1', 'defaults';
  -- A save from the current revision goes through once; the same save again is stale.
  update story_scripts set title = 'Renamed', revision = 2 where id = (select v from ids where k='st') and revision = 1;
  get diagnostics n = row_count; assert n = 1, 'fresh save';
  update story_scripts set title = 'Stale', revision = 2 where id = (select v from ids where k='st') and revision = 1;
  get diagnostics n = row_count; assert n = 0, 'stale save refused';
  begin
    insert into story_scripts (title, format_version, content) values ('Bad', 1, '{"scenes":"nope"}');
    raise exception 'malformed content was allowed';
  exception when check_violation then null;
  end;
  begin
    insert into story_scripts (title, format_version, content) values ('Bad', 1, '{}');
    raise exception 'content without scenes was allowed';
  exception when check_violation then null;
  end;
end $$;

-- Another user sees and changes nothing, and can't link a scenario that isn't theirs.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';
do $$ begin
  assert (select count(*) from story_scripts) = 0, 'B sees no stories';
  begin
    insert into story_scripts (scenario_id, title, format_version, content)
      values ((select v from ids where k='sc'), 'Theirs', 1, '{"scenes":[]}');
    raise exception 'linked another user''s scenario';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into story_scripts (owner_id, title, format_version, content)
      values ('00000000-0000-0000-0000-0000000000e1', 'Planted', 1, '{"scenes":[]}');
    raise exception 'wrote a story for another user';
  exception when insufficient_privilege then null;
  end;
end $$;
update story_scripts set title = 'hacked';
delete from story_scripts;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$ begin
  assert (select title from story_scripts) = 'Renamed', 'untouched by B';
end $$;
delete from scenarios where id = (select v from ids where k='sc');
do $$ begin
  assert (select count(*) from story_scripts where scenario_id is null) = 1, 'story outlives its scenario';
end $$;
reset role;

-- Signed-out visitors have no access at all.
set role anon;
do $$ begin
  begin
    perform 1 from story_scripts;
    assert not found, 'anon sees nothing';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
\echo scripts_test ok
