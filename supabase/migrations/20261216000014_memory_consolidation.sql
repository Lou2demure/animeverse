-- =============================================================================
-- Memory consolidation. A turn may merge a character's old minor memories
-- into one summary memory. The originals stay (is_active = false,
-- superseded_by = the summary, superseded_turn = the turn of the merge), so
-- nothing is lost. Branching from before the merge reactivates them.
-- =============================================================================

alter table public.character_memories add column if not exists superseded_turn int;

alter function public.apply_story_turn(uuid, int, jsonb) rename to apply_story_turn_endings;
revoke execute on function public.apply_story_turn_endings(uuid, int, jsonb) from public, anon;

create function public.apply_story_turn(p_session uuid, p_expected_turn int, p jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_turn int;
  v_c jsonb := p -> 'consolidation';
  v_char uuid;
  v_ids uuid[];
  v_summary uuid;
begin
  v_turn := public.apply_story_turn_endings(p_session, p_expected_turn, p);

  if jsonb_typeof(v_c) = 'object' and coalesce(trim(v_c ->> 'content'), '') <> '' then
    v_char := (v_c ->> 'characterId')::uuid;
    v_ids := array(select jsonb_array_elements_text(coalesce(v_c -> 'memoryIds', '[]'))::uuid);
    -- Every memory must be an active memory of that character in this story.
    if cardinality(v_ids) >= 2 and cardinality(v_ids) = (
      select count(*) from character_memories
      where id = any(v_ids) and session_id = p_session and character_id = v_char and is_active) then
      insert into character_memories (session_id, character_id, owner_id, memory_type, content, epistemic_status,
                                      about_protagonist, importance, keywords, scene_index)
      values (p_session, v_char, v_uid, 'experience', left(v_c ->> 'content', 900), 'witnessed',
              coalesce((v_c ->> 'aboutProtagonist')::boolean, false),
              greatest(1, least(10, coalesce((v_c ->> 'importance')::int, 4))),
              coalesce((select array_agg(k) from (select jsonb_array_elements_text(coalesce(v_c -> 'keywords', '[]')) k limit 12) t), '{}'),
              v_turn)
      returning id into v_summary;
      update character_memories set is_active = false, superseded_by = v_summary, superseded_turn = v_turn
      where id = any(v_ids) and session_id = p_session;
    end if;
  end if;
  return v_turn;
end $$;

grant execute on function public.apply_story_turn(uuid, int, jsonb) to authenticated;

-- Branching: copies keep the merge if it happened by the branch turn;
-- otherwise the merged memories are active again (the summary isn't copied).
alter function public.branch_story(uuid, text, int) rename to branch_story_endings;
revoke execute on function public.branch_story_endings(uuid, text, int) from public, anon;

create function public.branch_story(p_session uuid, p_title text, p_turn int default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_new uuid;
  v_t int;
begin
  v_new := public.branch_story_endings(p_session, p_title, p_turn);
  v_t := coalesce(p_turn, (select turn from story_sessions where id = p_session));
  update character_memories n set
    is_active = case when o.superseded_turn > v_t then true else n.is_active end,
    superseded_turn = case when o.superseded_turn > v_t then null else o.superseded_turn end
  from character_memories o
  where n.session_id = v_new and o.session_id = p_session and o.superseded_turn is not null
    and n.character_id = o.character_id and n.created_at = o.created_at and n.content = o.content;
  return v_new;
end $$;

grant execute on function public.branch_story(uuid, text, int) to authenticated;
