-- =============================================================================
-- Chapters in play. The storyteller may close the current chapter (title and
-- summary); the next chapter starts on the following turn with a fresh scene,
-- and a milestone memory keeps the chapter's summary in the story's memory.
-- =============================================================================

alter table public.chapters add column started_turn int not null default 1;

alter function public.apply_story_turn(uuid, int, jsonb) rename to apply_story_turn_core;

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
begin
  v_turn := public.apply_story_turn_core(p_session, p_expected_turn, p);
  if jsonb_typeof(v_end) <> 'object' or coalesce(v_end ->> 'title', '') = '' then
    return v_turn;
  end if;

  select * into v_sess from story_sessions where id = p_session;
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

grant execute on function public.apply_story_turn(uuid, int, jsonb), public.apply_story_turn_core(uuid, int, jsonb) to authenticated;
