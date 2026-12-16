-- =============================================================================
-- Phase 3: playable stories.
--
-- start_story() creates a session with frozen snapshots and the initial
-- character and relationship state. apply_story_turn() saves one validated
-- turn atomically: messages, the player's decision, relationship changes
-- (with reasons), memories, events and who witnessed them, flags,
-- consequences, presence, location/scene and the session counters.
--
-- Both run as SECURITY INVOKER, so RLS still applies to every row.
-- =============================================================================

alter table public.story_sessions
  add column turn int not null default 0,
  add column current_location_id uuid,
  add column stage jsonb,
  add column shown_illustration_ids uuid[] not null default '{}',
  add column pending_choices jsonb not null default '[]'::jsonb;

alter table public.dialogue_messages add column turn int not null default 0;
alter table public.story_events add column turn int not null default 0;
alter table public.story_memories add column turn int not null default 0;
create index dialogue_messages_session_seq_idx on public.dialogue_messages (session_id, seq desc);

-- ---------------------------------------------------------------------------
create or replace function public.start_story(p jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_snap jsonb := p -> 'snapshot';
  v_id uuid;
  v_chapter uuid;
  v_scene uuid;
  v_loc uuid := nullif(p ->> 'locationId', '')::uuid;
begin
  if v_uid is null then raise exception 'not signed in' using errcode = '42501'; end if;

  insert into story_sessions (owner_id, scenario_id, title, scenario_snapshot, protagonist_snapshot, current_location_id)
  values (v_uid, nullif(v_snap ->> 'scenarioId', '')::uuid, p ->> 'title', v_snap, v_snap -> 'protagonist', v_loc)
  returning id into v_id;

  insert into chapters (session_id, owner_id, index, title) values (v_id, v_uid, 1, 'Chapter 1') returning id into v_chapter;
  insert into scenes (session_id, chapter_id, owner_id, index, location, location_id)
  values (v_id, v_chapter, v_uid, 1,
          coalesce((select l ->> 'name' from jsonb_array_elements(v_snap -> 'locations') l where l ->> 'id' = v_loc::text), ''),
          (select id from scenario_locations where id = v_loc))
  returning id into v_scene;
  update story_sessions set current_chapter_id = v_chapter, current_scene_id = v_scene where id = v_id;

  insert into character_states (session_id, character_id, owner_id, character_snapshot, is_present, emotional_state)
  select v_id, (c ->> 'characterId')::uuid, v_uid, c, coalesce((c ->> 'isPresent')::boolean, false),
         jsonb_build_object('mood', coalesce(c ->> 'mood', ''))
  from jsonb_array_elements(coalesce(p -> 'characters', '[]')) as t(c)
  where exists (select 1 from characters where id = (c ->> 'characterId')::uuid);

  insert into relationship_states (session_id, owner_id, subject_character_id, target_character_id, label,
                                   friendship, affection, trust, romance, respect, rivalry, hostility, jealousy)
  select v_id, v_uid, (r ->> 'characterId')::uuid, null, coalesce(r ->> 'label', ''),
         (r ->> 'friendship')::smallint, (r ->> 'affection')::smallint, (r ->> 'trust')::smallint, (r ->> 'romance')::smallint,
         (r ->> 'respect')::smallint, (r ->> 'rivalry')::smallint, (r ->> 'hostility')::smallint, (r ->> 'jealousy')::smallint
  from jsonb_array_elements(coalesce(p -> 'relationships', '[]')) as t(r)
  where exists (select 1 from characters where id = (r ->> 'characterId')::uuid);

  return v_id;
end $$;

-- ---------------------------------------------------------------------------
create or replace function public.apply_story_turn(p_session uuid, p_expected_turn int, p jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sess story_sessions%rowtype;
  v_turn int := (p ->> 'turn')::int;
  v_seq bigint;
  v_scene uuid;
  v_scene_index int;
  v_loc uuid := nullif(p ->> 'locationId', '')::uuid;
  v_event uuid;
  v_rel uuid;
  v_n int;
  r record;
  v_pi jsonb := p -> 'playerInput';
begin
  select * into v_sess from story_sessions where id = p_session and owner_id = v_uid for update;
  if not found then raise exception 'story not found' using errcode = 'P0002'; end if;
  if v_sess.turn <> p_expected_turn or v_turn <> p_expected_turn + 1 then
    raise exception 'turn conflict' using errcode = '40001';
  end if;

  select coalesce(max(seq), 0) into v_seq from dialogue_messages where session_id = p_session;

  -- A new scene starts when the location changes.
  v_scene := v_sess.current_scene_id;
  if v_loc is distinct from v_sess.current_location_id then
    select coalesce(max(index), 0) + 1 into v_scene_index from scenes where session_id = p_session;
    update scenes set status = 'completed', completed_at = now() where id = v_sess.current_scene_id;
    insert into scenes (session_id, chapter_id, owner_id, index, location, location_id)
    values (p_session, v_sess.current_chapter_id, v_uid, v_scene_index,
            coalesce((select l ->> 'name' from jsonb_array_elements(v_sess.scenario_snapshot -> 'locations') l where l ->> 'id' = v_loc::text), ''),
            (select id from scenario_locations where id = v_loc))
    returning id into v_scene;
  end if;

  -- The player's input and the decision it represents.
  if jsonb_typeof(v_pi) = 'object' then
    v_seq := v_seq + 1;
    insert into dialogue_messages (session_id, scene_id, owner_id, seq, turn, kind, speaker_name, content)
    values (p_session, v_scene, v_uid, v_seq, v_turn, 'player', v_sess.protagonist_snapshot ->> 'name', v_pi ->> 'text');
    insert into story_decisions (session_id, scene_id, owner_id, offered_choices, chosen_text, was_free_text)
    values (p_session, v_scene, v_uid, coalesce(v_pi -> 'offeredChoices', '[]'), v_pi ->> 'text', coalesce((v_pi ->> 'wasFreeText')::boolean, false));
    insert into story_memories (session_id, owner_id, kind, content, importance, keywords, turn)
    values (p_session, v_uid, 'decision',
            (v_sess.protagonist_snapshot ->> 'name') || case when (v_pi ->> 'wasFreeText')::boolean then ' said/did: ' else ' chose: ' end || (v_pi ->> 'text'),
            3, coalesce((select array_agg(k) from jsonb_array_elements_text(p -> 'playerKeywords') k), '{}'), v_turn);
  end if;

  -- Story beats
  insert into dialogue_messages (session_id, scene_id, owner_id, seq, turn, kind, speaker_character_id, speaker_name, content, expression)
  select p_session, v_scene, v_uid, v_seq + ord, v_turn, (b ->> 'kind')::message_kind,
         (select id from characters where id = nullif(b ->> 'speakerId', '')::uuid), b ->> 'speakerName', b ->> 'content', b ->> 'expression'
  from jsonb_array_elements(coalesce(p -> 'beats', '[]')) with ordinality as t(b, ord);
  get diagnostics v_n = row_count;
  v_seq := v_seq + v_n;

  -- Presence and moods
  update character_states cs set is_present = x."isPresent", updated_at = now()
  from jsonb_to_recordset(coalesce(p -> 'presence', '[]')) as x("characterId" uuid, "isPresent" boolean)
  where cs.session_id = p_session and cs.character_id = x."characterId";
  update character_states cs set emotional_state = jsonb_build_object('mood', x.mood), updated_at = now()
  from jsonb_to_recordset(coalesce(p -> 'moods', '[]')) as x("characterId" uuid, mood text)
  where cs.session_id = p_session and cs.character_id = x."characterId";

  -- Relationship changes, each with its reason (memory of *why* feelings changed)
  for r in select * from jsonb_to_recordset(coalesce(p -> 'relationshipChanges', '[]'))
             as x("characterId" uuid, dimension text, amount int, reason text) loop
    if r.dimension not in ('friendship', 'affection', 'trust', 'romance', 'respect', 'rivalry', 'hostility', 'jealousy') then
      raise exception 'invalid relationship dimension %', r.dimension using errcode = '22023';
    end if;
    execute format(
      'update relationship_states set %1$I = greatest(%2$s, least(100, %1$I + $1)), updated_at = now()
       where session_id = $2 and subject_character_id = $3 and target_character_id is null returning id',
      r.dimension, case when r.dimension in ('rivalry', 'hostility', 'jealousy') then 0 else -100 end)
    using greatest(-15, least(15, r.amount)), p_session, r."characterId" into v_rel;
    if v_rel is not null then
      insert into relationship_events (relationship_id, owner_id, session_id, deltas, reason, scene_index)
      values (v_rel, v_uid, p_session, jsonb_build_object(r.dimension, r.amount), r.reason, v_turn);
    end if;
  end loop;

  -- Memories: per character, and story-level
  insert into character_memories (session_id, character_id, owner_id, memory_type, content, epistemic_status,
                                  about_protagonist, importance, keywords, scene_index)
  select p_session, (m ->> 'characterId')::uuid, v_uid, m ->> 'type', m ->> 'content', (m ->> 'epistemic')::epistemic_status,
         coalesce((m ->> 'aboutProtagonist')::boolean, false), greatest(1, least(10, (m ->> 'importance')::int)),
         coalesce((select array_agg(k) from jsonb_array_elements_text(m -> 'keywords') k), '{}'), v_turn
  from jsonb_array_elements(coalesce(p -> 'memories', '[]')) as t(m)
  where nullif(m ->> 'characterId', '') is not null
    and exists (select 1 from characters where id = (m ->> 'characterId')::uuid);

  insert into story_memories (session_id, owner_id, kind, content, importance, keywords, turn)
  select p_session, v_uid,
         case when m ->> 'type' in ('milestone', 'plot_thread', 'discovery', 'decision') then m ->> 'type' else 'milestone' end,
         m ->> 'content', greatest(1, least(10, (m ->> 'importance')::int)),
         coalesce((select array_agg(k) from jsonb_array_elements_text(m -> 'keywords') k), '{}'), v_turn
  from jsonb_array_elements(coalesce(p -> 'memories', '[]')) as t(m)
  where nullif(m ->> 'characterId', '') is null;

  -- Ground-truth event and who witnessed it
  if jsonb_typeof(p -> 'event') = 'object' then
    insert into story_events (session_id, owner_id, chapter_id, scene_id, title, description, importance, turn)
    values (p_session, v_uid, v_sess.current_chapter_id, v_scene, p -> 'event' ->> 'title', p -> 'event' ->> 'description',
            (p -> 'event' ->> 'importance')::importance_level, v_turn)
    returning id into v_event;
    insert into event_knowledge (event_id, character_id, owner_id, how)
    select v_event, w::uuid, v_uid, 'witnessed'
    from jsonb_array_elements_text(coalesce(p -> 'event' -> 'witnessIds', '[]')) w
    where exists (select 1 from characters where id = w::uuid);
  end if;

  -- Flags
  insert into story_flags (session_id, owner_id, key, value)
  select p_session, v_uid, f ->> 'key', to_jsonb(f ->> 'value')
  from jsonb_array_elements(coalesce(p -> 'flags', '[]')) as t(f)
  on conflict (session_id, key) do update set value = excluded.value, updated_at = now();

  -- Consequences
  update pending_consequences set status = 'fired', resolved_at = now()
  where session_id = p_session and status = 'pending'
    and id in (select x::uuid from jsonb_array_elements_text(coalesce(p -> 'firedConsequenceIds', '[]')) x);
  insert into pending_consequences (session_id, owner_id, description, trigger_condition, earliest_scene_index)
  select p_session, v_uid, c ->> 'description', coalesce(c ->> 'triggerCondition', ''), (c ->> 'earliestTurn')::int
  from jsonb_array_elements(coalesce(p -> 'newConsequences', '[]')) as t(c);

  update story_sessions set
    turn = v_turn,
    current_location_id = v_loc,
    current_scene_id = v_scene,
    stage = p -> 'stage',
    shown_illustration_ids = case when nullif(p ->> 'shownIllustrationId', '') is null then shown_illustration_ids
                                  else array(select distinct unnest(shown_illustration_ids || (p ->> 'shownIllustrationId')::uuid)) end,
    pending_choices = coalesce(p -> 'choices', '[]'),
    running_summary = coalesce(nullif(p ->> 'summary', ''), running_summary),
    message_count = v_seq,
    last_played_at = now()
  where id = p_session;

  return v_turn;
end $$;

grant execute on function public.start_story(jsonb), public.apply_story_turn(uuid, int, jsonb) to authenticated;
