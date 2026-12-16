-- RLS isolation tests. Run with scripts/test-db.sh (fails on first error).
\set ON_ERROR_STOP on

-- Two users (as superuser; trigger creates profiles)
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test', '{"display_name":"Alice"}'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test', '{}');

do $$ begin
  assert (select display_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 'Alice',
    'profile trigger should copy display_name';
  assert (select display_name from public.profiles where id = '00000000-0000-0000-0000-00000000000b') = 'Traveler',
    'profile trigger should default display_name';
end $$;

-- ---- act as Alice --------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

insert into public.characters (id, owner_id, name) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Hikari');
insert into public.character_profiles (character_id, owner_id, personality)
  values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '{"traits":["proud"]}');
insert into public.scenarios (id, owner_id, title, genres) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Academy Secrets', '{romance,mystery}');
insert into public.scenario_characters (scenario_id, character_id, owner_id)
  values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a');
insert into public.story_sessions (id, owner_id, scenario_id, title) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 'Run 1');
insert into public.relationship_states (id, session_id, owner_id, subject_character_id, target_character_id, trust)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
          '10000000-0000-0000-0000-000000000001', null, 10);
insert into public.relationship_events (relationship_id, owner_id, session_id, deltas, reason)
  values ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', '30000000-0000-0000-0000-000000000001',
          '{"trust":10}', 'Kept the secret');
insert into public.story_events (id, session_id, owner_id, title, description, is_secret)
  values ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
          'Hidden letter', 'Hikari wrote the anonymous letter.', true);
insert into public.event_knowledge (event_id, character_id, owner_id, how)
  values ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'witnessed');
insert into public.character_memories (session_id, character_id, owner_id, content, epistemic_status, about_protagonist)
  values ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
          'The transfer student promised to keep my secret.', 'witnessed', true);
insert into public.save_checkpoints (session_id, owner_id, slot, label)
  values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 1, 'Before the festival');
update public.profiles set display_name = 'Alice B' where id = '00000000-0000-0000-0000-00000000000a';

-- Alice cannot create rows owned by Bob
do $$ begin
  begin
    insert into public.characters (owner_id, name) values ('00000000-0000-0000-0000-00000000000b', 'Spoof');
    raise exception 'expected RLS violation';
  exception when insufficient_privilege then null;
  end;
end $$;

-- duplicate protagonist relationship row is rejected (nulls not distinct)
do $$ begin
  begin
    insert into public.relationship_states (session_id, owner_id, subject_character_id, target_character_id)
      values ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a',
              '10000000-0000-0000-0000-000000000001', null);
    raise exception 'expected unique violation';
  exception when unique_violation then null;
  end;
end $$;

-- ---- act as Bob ----------------------------------------------------------
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';

do $$ begin
  assert (select count(*) from public.characters) = 0, 'Bob must not see Alice characters';
  assert (select count(*) from public.character_profiles) = 0, 'Bob must not see profiles data';
  assert (select count(*) from public.scenarios) = 0, 'Bob must not see private scenarios';
  assert (select count(*) from public.story_sessions) = 0, 'Bob must not see Alice sessions';
  assert (select count(*) from public.relationship_states) = 0, 'relationships isolated';
  assert (select count(*) from public.relationship_events) = 0, 'relationship history isolated';
  assert (select count(*) from public.story_events) = 0, 'events isolated';
  assert (select count(*) from public.event_knowledge) = 0, 'knowledge isolated';
  assert (select count(*) from public.character_memories) = 0, 'memories isolated';
  assert (select count(*) from public.save_checkpoints) = 0, 'saves isolated';
  assert (select count(*) from public.profiles) = 1, 'Bob sees only own profile';
end $$;

-- Bob cannot attach his own row to Alice's character (composite FK)
insert into public.scenarios (id, owner_id, title) values
  ('20000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000b', 'Bob story');
do $$ begin
  begin
    insert into public.scenario_characters (scenario_id, character_id, owner_id)
      values ('20000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b');
    raise exception 'expected FK violation';
  exception when foreign_key_violation then null;
  end;
end $$;

-- Bob's update/delete against Alice's rows affect nothing
update public.characters set name = 'Hacked' where id = '10000000-0000-0000-0000-000000000001';
delete from public.story_sessions where id = '30000000-0000-0000-0000-000000000001';
update public.profiles set display_name = 'Hacked' where id = '00000000-0000-0000-0000-00000000000a';

-- Public scenarios become visible once Alice publishes
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
update public.scenarios set visibility = 'public', status = 'ready' where id = '20000000-0000-0000-0000-000000000001';
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from public.scenarios where id = '20000000-0000-0000-0000-000000000001') = 1, 'public scenario readable';
  update public.scenarios set title = 'Hacked' where id = '20000000-0000-0000-0000-000000000001';
end $$;

-- Storage: Bob cannot write into Alice's folder
do $$ begin
  begin
    insert into storage.objects (bucket_id, name) values ('character-images', '00000000-0000-0000-0000-00000000000a/x/evil.png');
    raise exception 'expected storage RLS violation';
  exception when insufficient_privilege then null;
  end;
end $$;
insert into storage.objects (bucket_id, name) values ('character-images', '00000000-0000-0000-0000-00000000000b/c/ok.png');

-- ---- verify as superuser ---------------------------------------------------
reset role;
do $$ begin
  assert (select name from public.characters where id = '10000000-0000-0000-0000-000000000001') = 'Hikari', 'name unchanged';
  assert (select title from public.scenarios where id = '20000000-0000-0000-0000-000000000001') = 'Academy Secrets', 'title unchanged';
  assert (select count(*) from public.story_sessions) = 1, 'session not deleted';
  assert (select display_name from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 'Alice B', 'profile only changed by owner';
end $$;

-- Cascade: deleting the auth user removes all their content
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from public.characters) = 0, 'cascade characters';
  assert (select count(*) from public.character_memories) = 0, 'cascade memories';
  assert (select count(*) from public.save_checkpoints) = 0, 'cascade saves';
end $$;

-- Every table in public has RLS on, and no policy opens anything to anonymous visitors.
do $$ declare missing text; open_policies text; begin
  select string_agg(tablename, ', ') into missing from pg_tables where schemaname = 'public' and not rowsecurity;
  assert missing is null, 'tables without RLS: ' || missing;
  select string_agg(tablename || '.' || policyname, ', ') into open_policies
  from pg_policies where schemaname in ('public', 'storage') and (roles && array['anon', 'public']::name[]);
  assert open_policies is null, 'policies open to anon/public: ' || open_policies;
  -- every SECURITY DEFINER function pins its search_path
  assert not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'definer function without search_path';
end $$;

\echo 'RLS tests passed'
