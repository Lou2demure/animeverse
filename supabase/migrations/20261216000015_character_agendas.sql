-- =============================================================================
-- Character autonomy. Each character in a story has a current goal
-- (character_states.current_goals, first item) and, while off stage, a
-- whereabouts line. The storyteller updates them through p->'agendas'.
-- Arrivals and departures are saved as 'system' dialogue lines with a reason
-- (already supported by the beats insert). Turn snapshots copy whole
-- character_states rows, so branching restores goals too.
-- =============================================================================

alter table public.character_states add column if not exists whereabouts text not null default '';

alter function public.apply_story_turn(uuid, int, jsonb) rename to apply_story_turn_consolidation;
revoke execute on function public.apply_story_turn_consolidation(uuid, int, jsonb) from public, anon;

create function public.apply_story_turn(p_session uuid, p_expected_turn int, p jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_turn int;
begin
  v_turn := public.apply_story_turn_consolidation(p_session, p_expected_turn, p);
  update character_states cs set
    current_goals = case when coalesce(x.goal, '') <> '' then jsonb_build_array(left(x.goal, 160)) else cs.current_goals end,
    whereabouts = case when coalesce(x.whereabouts, '') <> '' then left(x.whereabouts, 160) else cs.whereabouts end,
    updated_at = now()
  from jsonb_to_recordset(coalesce(p -> 'agendas', '[]')) as x("characterId" uuid, goal text, whereabouts text)
  where cs.session_id = p_session and cs.character_id = x."characterId";
  if jsonb_array_length(coalesce(p -> 'agendas', '[]')) > 0 then
    perform public.capture_turn_state(p_session); -- the snapshot taken inside must include the new goals
  end if;
  return v_turn;
end $$;

grant execute on function public.apply_story_turn(uuid, int, jsonb) to authenticated;
