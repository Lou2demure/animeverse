-- =============================================================================
-- Branch from an earlier turn. After every turn the in-place state (session
-- fields, character and relationship state, flags, consequence statuses,
-- chapters) is captured in story_turn_states. branch_story() takes an
-- optional turn: the copy is the story as it was right after that turn.
-- Rows that only accumulate (dialogue, decisions, memories, events,
-- relationship reasons) are filtered by turn / that turn's transaction time.
-- =============================================================================

create table public.story_turn_states (
  session_id uuid not null,
  owner_id uuid not null,
  turn int not null,
  state jsonb not null,
  created_at timestamptz not null default now(),
  primary key (session_id, turn),
  foreign key (session_id, owner_id) references public.story_sessions (id, owner_id) on delete cascade
);
alter table public.story_turn_states enable row level security;
create policy story_turn_states_owner_all on public.story_turn_states for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
grant select, insert, update, delete on public.story_turn_states to authenticated;

create or replace function public.capture_turn_state(p_session uuid)
returns void language sql security invoker set search_path = public as $$
  insert into story_turn_states (session_id, owner_id, turn, state)
  select s.id, s.owner_id, s.turn, jsonb_build_object(
    'session', jsonb_build_object(
      'current_location_id', s.current_location_id, 'running_summary', s.running_summary, 'stage', s.stage,
      'shown_illustration_ids', to_jsonb(s.shown_illustration_ids), 'pending_choices', s.pending_choices,
      'message_count', s.message_count,
      'chapter_index', (select index from chapters where id = s.current_chapter_id),
      'scene_index', (select index from scenes where id = s.current_scene_id)),
    'characters', (select coalesce(jsonb_agg(to_jsonb(cs) - 'session_id' - 'owner_id'), '[]') from character_states cs where cs.session_id = s.id),
    'relationships', (select coalesce(jsonb_agg(to_jsonb(r) - 'session_id' - 'owner_id'), '[]') from relationship_states r where r.session_id = s.id),
    'flags', (select coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value)), '[]') from story_flags where session_id = s.id),
    'consequences', (select coalesce(jsonb_object_agg(id, status), '{}') from pending_consequences where session_id = s.id),
    'chapters', (select coalesce(jsonb_agg(jsonb_build_object('index', index, 'title', title, 'summary', summary, 'status', status)), '[]')
                 from chapters where session_id = s.id))
  from story_sessions s where s.id = p_session
  on conflict (session_id, turn) do update set state = excluded.state, created_at = now();
$$;

create or replace function public.apply_story_turn(p_session uuid, p_expected_turn int, p jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_turn int;
  v_sess story_sessions%rowtype;
  v_chapter chapters%rowtype;
  v_new_chapter uuid;
  v_scene uuid;
  v_end jsonb := p -> 'chapterEnd';
  v_rel uuid;
  r record;
begin
  v_turn := public.apply_story_turn_core(p_session, p_expected_turn, p);
  select * into v_sess from story_sessions where id = p_session;

  -- How cast members feel about each other (directed pairs, created on first change)
  for r in select * from jsonb_to_recordset(coalesce(p -> 'npcRelationshipChanges', '[]'::jsonb))
             as x("fromId" uuid, "toId" uuid, dimension text, amount int, reason text) loop
    if r.dimension not in ('friendship', 'affection', 'trust', 'romance', 'respect', 'rivalry', 'hostility', 'jealousy') then
      raise exception 'invalid relationship dimension %', r.dimension using errcode = '22023';
    end if;
    continue when r."fromId" = r."toId"
      or not exists (select 1 from characters where id = r."fromId")
      or not exists (select 1 from characters where id = r."toId");
    insert into relationship_states (session_id, owner_id, subject_character_id, target_character_id, label)
    values (p_session, v_uid, r."fromId", r."toId",
            coalesce((select n ->> 'label' from jsonb_array_elements(v_sess.scenario_snapshot -> 'npcRelationships') n
                      where n ->> 'fromCharacterId' = r."fromId"::text and n ->> 'toCharacterId' = r."toId"::text limit 1), ''))
    on conflict (session_id, subject_character_id, target_character_id) do nothing;
    execute format(
      'update relationship_states set %1$I = greatest(%2$s, least(100, %1$I + $1)), updated_at = now()
       where session_id = $2 and subject_character_id = $3 and target_character_id = $4 returning id',
      r.dimension, case when r.dimension in ('rivalry', 'hostility', 'jealousy') then 0 else -100 end)
    using greatest(-15, least(15, r.amount)), p_session, r."fromId", r."toId" into v_rel;
    insert into relationship_events (relationship_id, owner_id, session_id, deltas, reason, scene_index)
    values (v_rel, v_uid, p_session, jsonb_build_object(r.dimension, r.amount), coalesce(r.reason, ''), v_turn);
  end loop;

  if jsonb_typeof(v_end) = 'object' and coalesce(v_end ->> 'title', '') <> '' then

  select * into v_chapter from chapters where id = v_sess.current_chapter_id;
  update chapters set title = left(v_end ->> 'title', 80), summary = left(coalesce(v_end ->> 'summary', ''), 1000),
                      status = 'completed', completed_at = now()
  where id = v_chapter.id;

  insert into chapters (session_id, owner_id, index, started_turn)
  values (p_session, v_uid, v_chapter.index + 1, v_turn + 1)
  returning id into v_new_chapter;

  update scenes set status = 'completed', completed_at = now() where id = v_sess.current_scene_id;
  insert into scenes (session_id, chapter_id, owner_id, index, location, location_id)
  select p_session, v_new_chapter, v_uid, coalesce(max(s.index), 0) + 1,
         coalesce((select l ->> 'name' from jsonb_array_elements(v_sess.scenario_snapshot -> 'locations') l
                   where l ->> 'id' = v_sess.current_location_id::text), ''),
         (select id from scenario_locations where id = v_sess.current_location_id)
  from scenes s where s.session_id = p_session
  returning id into v_scene;

  update story_sessions set current_chapter_id = v_new_chapter, current_scene_id = v_scene where id = p_session;

  insert into story_memories (session_id, owner_id, kind, content, importance, keywords, turn)
  values (p_session, v_uid, 'milestone',
          left(format('Chapter %s, "%s", ended: %s', v_chapter.index, v_end ->> 'title', coalesce(v_end ->> 'summary', '')), 1200),
          8, coalesce((select array_agg(k) from jsonb_array_elements_text(p -> 'chapterKeywords') k), '{}'), v_turn);
  end if;

  perform public.capture_turn_state(p_session);
  return v_turn;
end $$;

drop function public.branch_story(uuid, text);
create function public.branch_story(p_session uuid, p_title text, p_turn int default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_old story_sessions%rowtype;
  v_new uuid;
  v_rel jsonb;
  v_ev jsonb;
  v_t int;
  v_full boolean;
  v_cut timestamptz := 'infinity';
  v_snap jsonb;
begin
  select * into v_old from story_sessions where id = p_session and owner_id = v_uid;
  if not found then raise exception 'story not found' using errcode = 'P0002'; end if;
  v_t := coalesce(p_turn, v_old.turn);
  v_full := v_t = v_old.turn;
  if not v_full then
    select state into v_snap from story_turn_states where session_id = p_session and turn = v_t;
    if v_snap is null or v_t > v_old.turn or v_t < 1 then
      raise exception 'This story can''t be branched from that turn.' using errcode = 'P0001';
    end if;
    -- Every row a turn writes shares that turn's transaction time.
    select max(created_at) into v_cut from dialogue_messages where session_id = p_session and turn <= v_t;
  end if;

  insert into story_sessions (owner_id, scenario_id, title, status, scenario_snapshot, protagonist_snapshot, message_count,
                              ending_key, running_summary, parent_session_id, turn, current_location_id, stage,
                              shown_illustration_ids, pending_choices)
  values (v_uid, v_old.scenario_id, left(coalesce(nullif(trim(p_title), ''), v_old.title), 200), v_old.status,
          v_old.scenario_snapshot, v_old.protagonist_snapshot, v_old.message_count, v_old.ending_key, v_old.running_summary,
          v_old.id, v_old.turn, v_old.current_location_id, v_old.stage, v_old.shown_illustration_ids, v_old.pending_choices)
  returning id into v_new;
  if not v_full then
    update story_sessions set
      turn = v_t,
      current_location_id = nullif(v_snap -> 'session' ->> 'current_location_id', '')::uuid,
      running_summary = coalesce(v_snap -> 'session' ->> 'running_summary', ''),
      stage = v_snap -> 'session' -> 'stage',
      shown_illustration_ids = array(select jsonb_array_elements_text(coalesce(v_snap -> 'session' -> 'shown_illustration_ids', '[]'))::uuid),
      pending_choices = coalesce(v_snap -> 'session' -> 'pending_choices', '[]'),
      message_count = coalesce((v_snap -> 'session' ->> 'message_count')::int, 0),
      status = 'active', ending_key = null
    where id = v_new;
  end if;

  insert into chapters (session_id, owner_id, index, title, summary, status, created_at, completed_at, started_turn)
  select v_new, v_uid, c.index,
         case when v_full then c.title else coalesce(sc ->> 'title', c.title) end,
         case when v_full then c.summary else coalesce(sc ->> 'summary', c.summary) end,
         case when v_full then c.status else coalesce(sc ->> 'status', c.status) end,
         c.created_at, case when v_full or sc ->> 'status' = 'completed' then c.completed_at end, c.started_turn
  from chapters c
  left join lateral (select x from jsonb_array_elements(v_snap -> 'chapters') x where (x ->> 'index')::int = c.index limit 1) as t(sc) on true
  where c.session_id = p_session and c.started_turn <= v_t;

  insert into scenes (session_id, chapter_id, owner_id, index, location, time_of_day, present_character_ids, summary,
                      status, created_at, completed_at, location_id, background_id)
  select v_new, nc.id, v_uid, s.index, s.location, s.time_of_day, s.present_character_ids, s.summary,
         s.status, s.created_at, s.completed_at, s.location_id, s.background_id
  from scenes s
  left join chapters oc on oc.id = s.chapter_id
  left join chapters nc on nc.session_id = v_new and nc.index = oc.index
  where s.session_id = p_session and s.created_at <= v_cut;

  update story_sessions set
    current_chapter_id = case when v_full
      then (select nc.id from chapters oc join chapters nc on nc.session_id = v_new and nc.index = oc.index where oc.id = v_old.current_chapter_id)
      else (select id from chapters where session_id = v_new and index = (v_snap -> 'session' ->> 'chapter_index')::int) end,
    current_scene_id = case when v_full
      then (select ns.id from scenes os join scenes ns on ns.session_id = v_new and ns.index = os.index where os.id = v_old.current_scene_id)
      else (select id from scenes where session_id = v_new and index = (v_snap -> 'session' ->> 'scene_index')::int) end
  where id = v_new;

  insert into dialogue_messages (session_id, scene_id, owner_id, seq, turn, kind, speaker_character_id, speaker_name,
                                 content, expression, meta, created_at)
  select v_new, ns.id, v_uid, m.seq, m.turn, m.kind, m.speaker_character_id, m.speaker_name, m.content, m.expression, m.meta, m.created_at
  from dialogue_messages m
  left join scenes os on os.id = m.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where m.session_id = p_session and m.turn <= v_t;

  insert into story_decisions (session_id, scene_id, owner_id, offered_choices, chosen_text, was_free_text, importance,
                               interpretation, created_at)
  select v_new, ns.id, v_uid, d.offered_choices, d.chosen_text, d.was_free_text, d.importance, d.interpretation, d.created_at
  from story_decisions d
  left join scenes os on os.id = d.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where d.session_id = p_session and d.created_at <= v_cut;

  insert into pending_consequences (session_id, owner_id, description, trigger_condition, earliest_scene_index, status,
                                    resolved_at, created_at)
  select v_new, v_uid, description, trigger_condition, earliest_scene_index,
         case when v_full then status else coalesce(v_snap -> 'consequences' ->> id::text, status) end,
         case when v_full or v_snap -> 'consequences' ->> id::text <> 'pending' then resolved_at end, created_at
  from pending_consequences where session_id = p_session and created_at <= v_cut;

  if v_full then
  insert into story_flags (session_id, owner_id, key, value, updated_at)
    select v_new, v_uid, key, value, updated_at from story_flags where session_id = p_session;
  
    insert into character_states (session_id, character_id, owner_id, character_snapshot, is_present, emotional_state,
                                  current_goals, private_agenda, current_outfit, current_expression)
    select v_new, character_id, v_uid, character_snapshot, is_present, emotional_state, current_goals, private_agenda,
           current_outfit, current_expression
    from character_states where session_id = p_session;
  
    select coalesce(jsonb_object_agg(id, gen_random_uuid()), '{}') into v_rel from relationship_states where session_id = p_session;
    insert into relationship_states (id, session_id, owner_id, subject_character_id, target_character_id, friendship, affection,
                                     trust, romance, respect, rivalry, hostility, jealousy, label, milestones)
    select (v_rel ->> id::text)::uuid, v_new, v_uid, subject_character_id, target_character_id, friendship, affection,
           trust, romance, respect, rivalry, hostility, jealousy, label, milestones
    from relationship_states where session_id = p_session;
    insert into relationship_events (relationship_id, owner_id, session_id, deltas, reason, scene_index, created_at)
    select (v_rel ->> relationship_id::text)::uuid, v_uid, v_new, deltas, reason, scene_index, created_at
    from relationship_events where session_id = p_session;
  else
    insert into story_flags (session_id, owner_id, key, value)
    select v_new, v_uid, f ->> 'key', f -> 'value' from jsonb_array_elements(coalesce(v_snap -> 'flags', '[]')) f;
    insert into character_states
    select (jsonb_populate_record(null::character_states, e || jsonb_build_object('session_id', v_new, 'owner_id', v_uid))).*
    from jsonb_array_elements(coalesce(v_snap -> 'characters', '[]')) e;
    select coalesce(jsonb_object_agg(e ->> 'id', gen_random_uuid()), '{}') into v_rel from jsonb_array_elements(coalesce(v_snap -> 'relationships', '[]')) e;
    insert into relationship_states
    select (jsonb_populate_record(null::relationship_states,
              e || jsonb_build_object('id', v_rel ->> (e ->> 'id'), 'session_id', v_new, 'owner_id', v_uid))).*
    from jsonb_array_elements(coalesce(v_snap -> 'relationships', '[]')) e;
    insert into relationship_events (relationship_id, owner_id, session_id, deltas, reason, scene_index, created_at)
    select (v_rel ->> relationship_id::text)::uuid, v_uid, v_new, deltas, reason, scene_index, created_at
    from relationship_events where session_id = p_session and created_at <= v_cut and v_rel ? relationship_id::text;
  end if;

  select coalesce(jsonb_object_agg(id, gen_random_uuid()), '{}') into v_ev from story_events where session_id = p_session and turn <= v_t;
  insert into story_events (id, session_id, owner_id, chapter_id, scene_id, event_type, title, description, importance,
                            is_secret, protagonist_knows, created_at, turn)
  select (v_ev ->> e.id::text)::uuid, v_new, v_uid, nc.id, ns.id, e.event_type, e.title, e.description, e.importance,
         e.is_secret, e.protagonist_knows, e.created_at, e.turn
  from story_events e
  left join chapters oc on oc.id = e.chapter_id
  left join chapters nc on nc.session_id = v_new and nc.index = oc.index
  left join scenes os on os.id = e.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where e.session_id = p_session and e.turn <= v_t;
  insert into event_knowledge (event_id, character_id, owner_id, how, believed_version, learned_from_character_id, created_at)
  select (v_ev ->> k.event_id::text)::uuid, k.character_id, v_uid, k.how, k.believed_version, k.learned_from_character_id, k.created_at
  from event_knowledge k join story_events e on e.id = k.event_id
  where e.session_id = p_session and e.turn <= v_t and k.created_at <= v_cut;

  insert into character_memories (session_id, character_id, owner_id, memory_type, content, epistemic_status,
                                  about_character_id, about_protagonist, source_event_id, importance, emotional_weight,
                                  keywords, is_active, scene_index, last_recalled_at, created_at)
  select v_new, character_id, v_uid, memory_type, content, epistemic_status, about_character_id, about_protagonist,
         (v_ev ->> source_event_id::text)::uuid, importance, emotional_weight, keywords, is_active, scene_index,
         last_recalled_at, created_at
  from character_memories where session_id = p_session and created_at <= v_cut;

  insert into story_memories (session_id, owner_id, kind, content, importance, status, keywords, covers_from_seq,
                              covers_to_seq, is_active, created_at, turn)
  select v_new, v_uid, kind, content, importance, status, keywords, covers_from_seq, covers_to_seq, is_active, created_at, turn
  from story_memories where session_id = p_session and turn <= v_t;

  insert into story_turn_states (session_id, owner_id, turn, state, created_at)
  select v_new, v_uid, turn, state, created_at from story_turn_states where session_id = p_session and turn <= v_t;

  return v_new;
end $$;


grant execute on function public.capture_turn_state(uuid), public.apply_story_turn(uuid, int, jsonb),
  public.branch_story(uuid, text, int) to authenticated;
