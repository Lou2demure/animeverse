-- Free local storyteller: calls to a model on the player's own computer cost
-- nothing, so they don't count toward the daily AI limit (a cost guard).
-- They still show in the usage summary.
create or replace function public.recent_ai_request_count(window_seconds int)
returns int language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.ai_requests
  where owner_id = auth.uid() and status <> 'rate_limited' and provider <> 'local'
    and created_at > now() - make_interval(secs => window_seconds);
$$;
