-- AI cost controls: reservations, budgets, credits, limits, alerts, admin.
\set ON_ERROR_STOP on
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'player@test'),
  ('00000000-0000-0000-0000-0000000000a2', 'other@test'),
  ('00000000-0000-0000-0000-0000000000ad', 'admin@test');
insert into ai_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');
update ai_settings set free_monthly_credits = 100, credits_per_usd = 1000, user_daily_limit_usd = 1,
  user_monthly_limit_usd = 2, daily_budget_usd = 5, monthly_budget_usd = 50, rate_limit_per_minute = 5,
  max_concurrent_per_user = 2, alert_thresholds = '{50,100}';

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$
declare r jsonb; r2 jsonb; r3 jsonb; st jsonb; acc record;
begin
  -- Free allowance granted on first use.
  assert (public.ai_my_credits()->>'free')::int = 100, 'monthly allowance';

  -- Worst case $0.06 = 60 credits: allowed and held.
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.06);
  assert (r->>'ok')::boolean, 'first reservation ' || r::text;
  assert (public.ai_my_credits()->>'held')::int = 60, 'held';

  -- A second concurrent call can't spend the same credits (40 left < 60).
  r2 := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.06);
  assert not (r2->>'ok')::boolean and r2->>'code' = 'credits', 'concurrent overspend blocked ' || r2::text;

  -- Settle: 1000 input + 1000 output on Opus 5.5 = $0.004 + $0.02 = $0.024 = 24 credits.
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 1000, 1000, 0, 0, 1200, null, false);
  assert (st->>'cost_usd')::numeric = 0.024, 'cost ' || st::text;
  assert (st->>'credits')::int = 24, 'credits';
  assert (public.ai_my_credits()->>'free')::int = 76, 'charged from free';
  assert (public.ai_my_credits()->>'held')::int = 0, 'hold released';

  -- Settling twice is refused.
  begin
    perform public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 1, 1, 0, 0, 1, null, false);
    assert false, 'settled twice';
  exception when no_data_found then null; end;

  -- Cache reads are cheap and savings are measured.
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.05);
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 100, 100, 10000, 0, 10, null, false);
  -- 100*4 + 100*20 + 10000*0.2 = 4400 / 1e6
  assert (st->>'cost_usd')::numeric = 0.0044, 'cache cost ' || st::text;
  -- 10000 * (4 - 0.2) / 1e6
  assert (st->>'cache_savings_usd')::numeric = 0.038, 'savings ' || st::text;

  -- Over-reporting is capped at twice the estimate.
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.01);
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 10000000, 0, 0, 0, 10, null, false);
  assert (st->>'cost_usd')::numeric = 0.02, 'capped ' || st::text;

  -- Balance never goes negative.
  select * into acc from ai_credit_accounts where user_id = auth.uid();
  assert acc.free_balance >= 0 and acc.paid_balance >= 0, 'no negative balances';

  -- Own-key and local calls skip credits but still count toward the rate limit.
  r := public.ai_reserve('byok', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 5);
  assert (r->>'ok')::boolean, 'byok ignores credits';
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 1000, 1000, 0, 0, 10, null, false);
  assert (st->>'credits')::int = 0, 'byok charges no credits';
  r := public.ai_reserve('local', 'local', 'qwen', 'narrate_turn', null, 0);
  assert (r->>'ok')::boolean, 'local ok';
  perform public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'qwen', 1, 1000, 1000, 0, 0, 10, null, false);
  -- 6 reservations in the last minute > limit 5.
  r := public.ai_reserve('local', 'local', 'qwen', 'narrate_turn', null, 0);
  assert not (r->>'ok')::boolean and r->>'code' = 'rate_limited', 'rate limit ' || r::text;
end $$;

-- A batch job holds its reservation for a day and doesn't block play.
reset role;
update ai_settings set rate_limit_per_minute = 100;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$
declare b jsonb; r1 jsonb; r2 jsonb;
begin
  b := public.ai_reserve('platform', 'anthropic', 'claude-haiku-5-5', 'consolidate_memories', null, 0.001, true);
  assert (b->>'ok')::boolean, 'batch reserve ' || b::text;
  r1 := public.ai_reserve('byok', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0);
  r2 := public.ai_reserve('byok', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0);
  assert (r1->>'ok')::boolean and (r2->>'ok')::boolean, 'batch does not use a concurrency slot';
  perform public.ai_settle((r1->>'reservation_id')::uuid, 'ok', null, 1, 1, 1, 0, 0, 1, null, false);
  perform public.ai_settle((r2->>'reservation_id')::uuid, 'ok', null, 1, 1, 1, 0, 0, 1, null, false);
  -- 1000 in + 1000 out on Haiku at half price: (0.1 + 0.5) / 1000 / 2 = 0.0003
  b := public.ai_settle((b->>'reservation_id')::uuid, 'ok', 'claude-haiku-5-5', 1, 1000, 1000, 0, 0, 1, null, true);
  assert (b->>'cost_usd')::numeric = 0.0003, 'batch half price ' || b::text;
end $$;

-- Players can't read reservations, counters or alerts, or write request rows or credits.
do $$ begin
  assert (select count(*) from ai_reservations) = 0, 'reservations hidden';
  assert (select count(*) from ai_spend_counters) = 0, 'counters hidden';
  assert (select count(*) from ai_credit_ledger) > 0, 'own ledger visible';
  begin
    update ai_credit_accounts set paid_balance = 999999 where user_id = auth.uid();
    assert (select paid_balance from ai_credit_accounts where user_id = auth.uid()) = 0, 'self top-up';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ai_admin_overview(30);
    assert false, 'non-admin read the dashboard';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ai_admin_update_settings('{"platform_paused": false, "daily_budget_usd": 1000}');
    assert false, 'non-admin changed settings';
  exception when insufficient_privilege then null; end;
  begin
    perform public.ai_bump_counter(public.ai_platform_scope(), -100, 0, 0);
    assert false, 'internal helper callable';
  exception when insufficient_privilege then null; end;
end $$;

-- Admin: dashboard, pause, credits.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
do $$
declare o jsonb; r jsonb;
begin
  o := public.ai_admin_overview(30);
  assert (o->'month'->>'spent_usd')::numeric = 0.0487, 'month spend ' || (o->'month')::text;
  assert (o->'totals'->>'cache_savings_usd')::numeric = 0.038, 'savings total';
  assert jsonb_array_length(o->'top_users') = 1, 'one user';
  assert (o->'by_mode') @> '[{"mode": "byok"}]', 'by mode';
  assert jsonb_array_length(o->'by_task_model') >= 1, 'by task and model';

  perform public.ai_admin_update_settings('{"platform_paused": true, "pause_reason": "test"}');
  perform public.ai_admin_adjust_credits('other@test', 500, 'grant', 'welcome');
  r := public.ai_admin_adjust_credits('00000000-0000-0000-0000-0000000000a2', -9999, 'adjust', 'clawback');
  assert (r->>'applied')::int = -500 and (r->>'paid_balance')::int = 0, 'clawback stops at zero ' || r::text;
  perform public.ai_admin_adjust_credits('00000000-0000-0000-0000-0000000000a2', 3000, 'purchase', 'test');
end $$;

-- Paused: hosted AI is refused, own key still works.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$
declare r jsonb;
begin
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.01);
  assert r->>'code' = 'paused', 'paused ' || r::text;
  r := public.ai_reserve('byok', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.01);
  assert (r->>'ok')::boolean, 'byok while paused';
  perform public.ai_settle((r->>'reservation_id')::uuid, 'ok', null, 1, 1, 1, 0, 0, 1, null, false);
end $$;

-- Budgets and alerts.
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
select public.ai_admin_update_settings('{"platform_paused": false, "daily_budget_usd": 0.1}') is not null;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$
declare r jsonb; st jsonb;
begin
  -- Spent today 0.0487 of 0.1; a $0.06 worst case would overshoot.
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.06);
  assert r->>'code' = 'platform_budget', 'daily budget ' || r::text;
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.01);
  assert (r->>'ok')::boolean, 'fits ' || r::text;
  -- Unknown model priced at the most expensive known rates (Fable: $40/M out).
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-future-9', 1, 0, 100, 0, 0, 1, null, false);
  assert (st->>'cost_usd')::numeric = 0.004, 'unknown model priced high ' || st::text;
  -- 0.0527 / 0.1 crosses 50%.
  assert st->'alerts' @> '[{"period": "day", "threshold": 50}]', 'alert fired ' || st::text;
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.001);
  st := public.ai_settle((r->>'reservation_id')::uuid, 'ok', 'claude-opus-5-5', 1, 1, 1, 0, 0, 1, null, false);
  assert not (st->'alerts' @> '[{"period": "day", "threshold": 50}]'), 'alert fires once';
end $$;

-- Per-user limit and stale reservations.
reset role;
update ai_settings set daily_budget_usd = 100, user_daily_limit_usd = 0.02;
update ai_reservations set expires_at = now() - interval '1 second' where false;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$
declare r jsonb;
begin
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.05);
  assert r->>'code' = 'user_limit', 'user daily limit ' || r::text;
end $$;
reset role;
update ai_settings set user_daily_limit_usd = 10, user_monthly_limit_usd = 10, rate_limit_per_minute = 100;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$
declare r jsonb; held int;
begin
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.05);
  assert (r->>'ok')::boolean, 'reserve ' || r::text;
  held := (public.ai_my_credits()->>'held')::int;
  assert held = 50, 'held 50';
end $$;
reset role;
update ai_reservations set expires_at = now() - interval '1 second' where status = 'active';
set role authenticated;
do $$
declare r jsonb; c jsonb;
begin
  r := public.ai_reserve('platform', 'anthropic', 'claude-opus-5-5', 'narrate_turn', null, 0.001);
  assert (r->>'ok')::boolean, 'after expiry ' || r::text;
  c := public.ai_my_credits();
  -- The stale one was charged its estimate (50) and released.
  assert (c->>'held')::int = 1, 'stale hold released ' || c::text;
end $$;
\echo 'AI cost control tests passed'
