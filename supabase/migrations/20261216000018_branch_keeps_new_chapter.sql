-- Branching right after a chapter closed lost the new chapter.
--
-- When turn N ends a chapter, apply_story_turn opens the next chapter with
-- started_turn = N + 1 and makes it current. branch_story_core copied only
-- chapters with started_turn <= N, so a branch from turn N had no current
-- chapter, and its next chapter-ending turn failed with
-- 'null value in column "index" of relation "chapters"'.
-- Copy chapters that start on the turn after the branch point too.
do $$
declare
  v_def text := pg_get_functiondef('public.branch_story_core(uuid, text, int)'::regprocedure);
  v_old text := 'where c.session_id = p_session and c.started_turn <= v_t;';
  v_new text := 'where c.session_id = p_session and c.started_turn <= v_t + 1;';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'branch_story_core does not contain the expected chapter filter';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
