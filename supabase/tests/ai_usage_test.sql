-- AI usage: quota counts skip rate-limited attempts; summaries are per user.
\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2');
-- Rows are written by ai_settle() (security definer); insert them directly here.
insert into ai_requests (owner_id, task, provider, status, input_tokens, output_tokens) values
  ('00000000-0000-0000-0000-0000000000e1', 'narrate_turn', 'anthropic', 'ok', 100, 50),
  ('00000000-0000-0000-0000-0000000000e1', 'narrate_turn', 'anthropic', 'error', 10, 0),
  ('00000000-0000-0000-0000-0000000000e1', 'narrate_turn', 'anthropic', 'rate_limited', null, null),
  ('00000000-0000-0000-0000-0000000000e1', 'consolidate_memories', 'anthropic', 'ok', 20, 5);
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$ begin
  assert public.recent_ai_request_count(60) = 3, 'rate-limited attempts do not count';
  assert (select calls from public.ai_usage_summary(now() - interval '1 day') where task = 'narrate_turn') = 2, 'calls';
  assert (select failures from public.ai_usage_summary(now() - interval '1 day') where task = 'narrate_turn') = 1, 'failures';
  assert (select input_tokens from public.ai_usage_summary(now() - interval '1 day') where task = 'narrate_turn') = 110, 'tokens';
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e2';
do $$ begin
  assert public.recent_ai_request_count(60) = 0, 'other user sees no count';
  assert (select count(*) from public.ai_usage_summary(now() - interval '1 day')) = 0, 'other user sees no usage';
  begin
    insert into ai_requests (owner_id, task, provider, status) values ('00000000-0000-0000-0000-0000000000e1', 'ping', 'x', 'ok');
    assert false, 'logged a request as someone else';
  exception when insufficient_privilege then null; end;
  begin
    insert into ai_requests (owner_id, task, provider, status) values (auth.uid(), 'ping', 'x', 'ok');
    assert false, 'players can no longer write their own request rows';
  exception when insufficient_privilege then null; end;
end $$;
\echo 'AI usage tests passed'
