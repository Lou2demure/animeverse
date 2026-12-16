-- =============================================================================
-- AI usage and quotas. Rate-limited attempts no longer count towards the
-- limit (they used no model time), and users can read a summary of their own
-- usage. Both functions run as the caller, so RLS keeps them to their rows.
-- =============================================================================

create or replace function public.recent_ai_request_count(window_seconds int)
returns int language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.ai_requests
  where owner_id = auth.uid() and status <> 'rate_limited'
    and created_at > now() - make_interval(secs => window_seconds);
$$;

create or replace function public.ai_usage_summary(p_since timestamptz)
returns table (task text, calls int, failures int, input_tokens bigint, output_tokens bigint)
language sql stable security invoker set search_path = public as $$
  select r.task,
         count(*) filter (where r.status <> 'rate_limited')::int,
         count(*) filter (where r.status not in ('ok', 'rate_limited'))::int,
         coalesce(sum(r.input_tokens), 0)::bigint,
         coalesce(sum(r.output_tokens), 0)::bigint
  from public.ai_requests r
  where r.owner_id = auth.uid() and r.created_at >= p_since
  group by r.task
  order by 2 desc;
$$;
grant execute on function public.ai_usage_summary(timestamptz) to authenticated;
create index if not exists ai_requests_owner_status_idx on public.ai_requests (owner_id, created_at desc) where status <> 'rate_limited';
