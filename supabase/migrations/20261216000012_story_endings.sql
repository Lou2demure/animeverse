-- =============================================================================
-- Story endings. The storyteller may end a story (happy, bittersweet, tragic,
-- open) with an epilogue once it has run long enough. An ended story takes no
-- more turns; branching from an earlier turn reopens that path.
-- =============================================================================

alter table public.story_sessions add column if not exists ending jsonb;

-- Turn snapshots now remember whether the story had ended at that turn.
create or replace function public.capture_turn_state(p_session uuid)
returns void language sql security invoker set search_path = public as $$
  insert into story_turn_states (session_id, owner_id, turn, state)
  select s.id, s.owner_id, s.turn, jsonb_build_object(
    'session', jsonb_build_object(
      'current_location_id', s.current_location_id, 'running_summary', s.running_summary, 'stage', s.stage,
      'shown_illustration_ids', to_jsonb(s.shown_illustration_ids), 'pending_choices', s.pending_choices,
      'message_count', s.message_count, 'status', s.status, 'ending', s.ending,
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

-- The previous wrapper keeps doing everything else; this one adds endings.
alter function public.apply_story_turn(uuid, int, jsonb) rename to apply_story_turn_knowledge;
revoke execute on function public.apply_story_turn_knowledge(uuid, int, jsonb) from public, anon;

create function public.apply_story_turn(p_session uuid, p_expected_turn int, p jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_turn int;
  v_end jsonb := p -> 'ending';
  v_kind text;
begin
  if exists (select 1 from story_sessions where id = p_session and status <> 'active') then
    raise exception 'This story has ended.' using errcode = 'P0001';
  end if;
  v_turn := public.apply_story_turn_knowledge(p_session, p_expected_turn, p);

  if jsonb_typeof(v_end) = 'object' and coalesce(trim(v_end ->> 'title'), '') <> '' then
    v_kind := v_end ->> 'kind';
    if v_kind not in ('happy', 'bittersweet', 'tragic', 'open') then
      raise exception 'invalid ending kind %', v_kind using errcode = '22023';
    end if;
    update story_sessions set
      status = 'completed', ending_key = v_kind, pending_choices = '[]',
      ending = jsonb_build_object('title', left(v_end ->> 'title', 80), 'kind', v_kind,
                                  'epilogue', left(coalesce(v_end ->> 'epilogue', ''), 2000), 'turn', v_turn)
    where id = p_session;
    update chapters set status = 'completed', completed_at = now()
    where id = (select current_chapter_id from story_sessions where id = p_session);
    insert into story_memories (session_id, owner_id, kind, content, importance, keywords, turn)
    values (p_session, v_uid, 'milestone', left(format('The story ended: "%s". %s', v_end ->> 'title', coalesce(v_end ->> 'epilogue', '')), 1200),
            10, '{}', v_turn);
    perform public.capture_turn_state(p_session);
  end if;
  return v_turn;
end $$;

grant execute on function public.apply_story_turn(uuid, int, jsonb) to authenticated;

-- Branching: a full copy keeps the ending; an earlier turn reopens the story.
alter function public.branch_story(uuid, text, int) rename to branch_story_core;
revoke execute on function public.branch_story_core(uuid, text, int) from public, anon;

create function public.branch_story(p_session uuid, p_title text, p_turn int default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_new uuid;
  v_old story_sessions%rowtype;
begin
  v_new := public.branch_story_core(p_session, p_title, p_turn);
  select * into v_old from story_sessions where id = p_session;
  update story_sessions set ending = case when status = 'completed' then v_old.ending end where id = v_new;
  return v_new;
end $$;

grant execute on function public.branch_story(uuid, text, int) to authenticated;
