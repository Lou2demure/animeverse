-- =============================================================================
-- Branching: copy a story exactly as it is now into a new session (with
-- parent_session_id set), so the player can try another path while the
-- original stays where it was. Everything that makes up the story's state is
-- copied: chapters, scenes, dialogue, decisions, consequences, flags,
-- character and relationship state (with the reasons), events and who knows
-- them, character and story memories.
-- =============================================================================

create or replace function public.branch_story(p_session uuid, p_title text)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_old story_sessions%rowtype;
  v_new uuid;
  v_rel jsonb;
  v_ev jsonb;
begin
  select * into v_old from story_sessions where id = p_session and owner_id = v_uid;
  if not found then raise exception 'story not found' using errcode = 'P0002'; end if;

  insert into story_sessions (owner_id, scenario_id, title, status, scenario_snapshot, protagonist_snapshot, message_count,
                              ending_key, running_summary, parent_session_id, turn, current_location_id, stage,
                              shown_illustration_ids, pending_choices)
  values (v_uid, v_old.scenario_id, left(coalesce(nullif(trim(p_title), ''), v_old.title), 200), v_old.status,
          v_old.scenario_snapshot, v_old.protagonist_snapshot, v_old.message_count, v_old.ending_key, v_old.running_summary,
          v_old.id, v_old.turn, v_old.current_location_id, v_old.stage, v_old.shown_illustration_ids, v_old.pending_choices)
  returning id into v_new;

  insert into chapters (session_id, owner_id, index, title, summary, status, created_at, completed_at, started_turn)
  select v_new, v_uid, index, title, summary, status, created_at, completed_at, started_turn
  from chapters where session_id = p_session;

  insert into scenes (session_id, chapter_id, owner_id, index, location, time_of_day, present_character_ids, summary,
                      status, created_at, completed_at, location_id, background_id)
  select v_new, nc.id, v_uid, s.index, s.location, s.time_of_day, s.present_character_ids, s.summary,
         s.status, s.created_at, s.completed_at, s.location_id, s.background_id
  from scenes s
  left join chapters oc on oc.id = s.chapter_id
  left join chapters nc on nc.session_id = v_new and nc.index = oc.index
  where s.session_id = p_session;

  update story_sessions set
    current_chapter_id = (select nc.id from chapters oc join chapters nc on nc.session_id = v_new and nc.index = oc.index
                          where oc.id = v_old.current_chapter_id),
    current_scene_id = (select ns.id from scenes os join scenes ns on ns.session_id = v_new and ns.index = os.index
                        where os.id = v_old.current_scene_id)
  where id = v_new;

  insert into dialogue_messages (session_id, scene_id, owner_id, seq, turn, kind, speaker_character_id, speaker_name,
                                 content, expression, meta, created_at)
  select v_new, ns.id, v_uid, m.seq, m.turn, m.kind, m.speaker_character_id, m.speaker_name, m.content, m.expression, m.meta, m.created_at
  from dialogue_messages m
  left join scenes os on os.id = m.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where m.session_id = p_session;

  insert into story_decisions (session_id, scene_id, owner_id, offered_choices, chosen_text, was_free_text, importance,
                               interpretation, created_at)
  select v_new, ns.id, v_uid, d.offered_choices, d.chosen_text, d.was_free_text, d.importance, d.interpretation, d.created_at
  from story_decisions d
  left join scenes os on os.id = d.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where d.session_id = p_session;

  insert into pending_consequences (session_id, owner_id, description, trigger_condition, earliest_scene_index, status,
                                    resolved_at, created_at)
  select v_new, v_uid, description, trigger_condition, earliest_scene_index, status, resolved_at, created_at
  from pending_consequences where session_id = p_session;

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

  select coalesce(jsonb_object_agg(id, gen_random_uuid()), '{}') into v_ev from story_events where session_id = p_session;
  insert into story_events (id, session_id, owner_id, chapter_id, scene_id, event_type, title, description, importance,
                            is_secret, protagonist_knows, created_at, turn)
  select (v_ev ->> e.id::text)::uuid, v_new, v_uid, nc.id, ns.id, e.event_type, e.title, e.description, e.importance,
         e.is_secret, e.protagonist_knows, e.created_at, e.turn
  from story_events e
  left join chapters oc on oc.id = e.chapter_id
  left join chapters nc on nc.session_id = v_new and nc.index = oc.index
  left join scenes os on os.id = e.scene_id
  left join scenes ns on ns.session_id = v_new and ns.index = os.index
  where e.session_id = p_session;
  insert into event_knowledge (event_id, character_id, owner_id, how, believed_version, learned_from_character_id, created_at)
  select (v_ev ->> k.event_id::text)::uuid, k.character_id, v_uid, k.how, k.believed_version, k.learned_from_character_id, k.created_at
  from event_knowledge k join story_events e on e.id = k.event_id
  where e.session_id = p_session;

  insert into character_memories (session_id, character_id, owner_id, memory_type, content, epistemic_status,
                                  about_character_id, about_protagonist, source_event_id, importance, emotional_weight,
                                  keywords, is_active, scene_index, last_recalled_at, created_at)
  select v_new, character_id, v_uid, memory_type, content, epistemic_status, about_character_id, about_protagonist,
         (v_ev ->> source_event_id::text)::uuid, importance, emotional_weight, keywords, is_active, scene_index,
         last_recalled_at, created_at
  from character_memories where session_id = p_session;

  insert into story_memories (session_id, owner_id, kind, content, importance, status, keywords, covers_from_seq,
                              covers_to_seq, is_active, created_at, turn)
  select v_new, v_uid, kind, content, importance, status, keywords, covers_from_seq, covers_to_seq, is_active, created_at, turn
  from story_memories where session_id = p_session;

  return v_new;
end $$;

grant execute on function public.branch_story(uuid, text) to authenticated;
