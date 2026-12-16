-- =============================================================================
-- Relationships between cast members in play. apply_story_turn() now also
-- applies npcRelationshipChanges: directed pairs (subject → target), created
-- on first change with the scenario's label, clamped like the protagonist's,
-- and each change recorded with its reason. Chapter handling is unchanged.
-- =============================================================================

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

  if jsonb_typeof(v_end) is distinct from 'object' or coalesce(v_end ->> 'title', '') = '' then
    return v_turn;
  end if;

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
  return v_turn;
end $$;

grant execute on function public.apply_story_turn(uuid, int, jsonb) to authenticated;
