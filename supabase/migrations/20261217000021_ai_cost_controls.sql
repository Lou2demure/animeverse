-- =============================================================================
-- AI cost controls: platform budgets, per-user limits, a credit ledger, rate
-- and concurrency limits, spend alerts, and an admin view of the costs.
--
-- Every hosted (platform-funded) model call goes through two functions:
--   ai_reserve()  before the call: checks the pause switch, the platform's
--                 daily and monthly budgets, the player's limits and credits,
--                 the rate limit and the concurrency limit, then holds the
--                 call's worst-case cost. Row locks make concurrent requests
--                 queue here, so parallel tabs or sessions can't overspend.
--   ai_settle()   after the call: prices the real token usage from
--                 ai_model_prices, releases the hold, charges the credits
--                 (never below zero), logs the request and fires alerts.
-- Own-key and local calls use the same two functions for rate and
-- concurrency limits only: they never touch the platform's budget or credits.
--
-- Additive only: no existing table loses data. Players can no longer insert
-- rows into ai_requests themselves (a fake row could inflate the platform's
-- spend and pause everyone); ai_settle() writes them now.
-- =============================================================================

-- ---------------------------------------------------------------- admins
create table public.ai_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.ai_admins enable row level security;
-- No policies: only SQL (the dashboard's owner) adds admins.

create or replace function public.is_ai_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ai_admins where user_id = auth.uid());
$$;

-- ---------------------------------------------------------------- settings
create table public.ai_settings (
  id boolean primary key default true check (id),
  platform_paused boolean not null default false,
  pause_reason text,
  daily_budget_usd numeric(12, 4) not null default 2 check (daily_budget_usd >= 0),
  monthly_budget_usd numeric(12, 4) not null default 20 check (monthly_budget_usd >= 0),
  user_daily_limit_usd numeric(12, 4) not null default 0.5 check (user_daily_limit_usd >= 0),
  user_monthly_limit_usd numeric(12, 4) not null default 3 check (user_monthly_limit_usd >= 0),
  user_daily_request_limit int not null default 400 check (user_daily_request_limit >= 0),
  -- 1 credit = 1/credits_per_usd dollars of provider cost (default: 1 credit = $0.001).
  credits_per_usd int not null default 1000 check (credits_per_usd > 0),
  free_monthly_credits bigint not null default 1000 check (free_monthly_credits >= 0),
  rate_limit_per_minute int not null default 10 check (rate_limit_per_minute > 0),
  max_concurrent_per_user int not null default 2 check (max_concurrent_per_user > 0),
  -- Hard cap on any one call's max_tokens (thinking counts toward it).
  max_output_tokens int not null default 16000 check (max_output_tokens between 256 and 128000),
  -- Percent of the daily / monthly budget at which an alert fires once.
  alert_thresholds int[] not null default '{50,80,100}',
  -- {"narrate_turn": "claude-opus-5-5", "consolidate_memories": "claude-haiku-5-5", ...}
  model_routing jsonb not null default '{}'::jsonb check (jsonb_typeof(model_routing) = 'object'),
  -- Send eligible background work to the Message Batches API (50% off).
  batch_background boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.ai_settings default values;
alter table public.ai_settings enable row level security;
create policy ai_settings_read on public.ai_settings for select to authenticated using (true);

-- ---------------------------------------------------------------- prices
-- USD per million tokens. Unknown models are priced at the provider's most
-- expensive known rates, so a new model is never under-counted.
create table public.ai_model_prices (
  provider text not null,
  model text not null,
  input_usd_per_mtok numeric(10, 4) not null check (input_usd_per_mtok >= 0),
  output_usd_per_mtok numeric(10, 4) not null check (output_usd_per_mtok >= 0),
  cache_read_usd_per_mtok numeric(10, 4) not null check (cache_read_usd_per_mtok >= 0),
  cache_write_usd_per_mtok numeric(10, 4) not null check (cache_write_usd_per_mtok >= 0),
  batch_discount numeric(4, 3) not null default 0.5 check (batch_discount between 0 and 1),
  -- Some models charge more once a prompt is longer than this (e.g. Haiku 5.5 above 100K).
  long_prompt_threshold int,
  long_prompt_multiplier numeric(6, 3) not null default 1,
  updated_at timestamptz not null default now(),
  primary key (provider, model)
);
alter table public.ai_model_prices enable row level security;
create policy ai_model_prices_read on public.ai_model_prices for select to authenticated using (true);

-- Anthropic list prices, December 2026 (cache write = 5-minute TTL, 1.25x input).
insert into public.ai_model_prices (provider, model, input_usd_per_mtok, output_usd_per_mtok, cache_read_usd_per_mtok, cache_write_usd_per_mtok, long_prompt_threshold, long_prompt_multiplier) values
  ('anthropic', 'claude-fable-5-2', 8, 40, 0.20, 10, null, 1),
  ('anthropic', 'claude-opus-5-5', 4, 20, 0.20, 5, null, 1),
  ('anthropic', 'claude-opus-5', 5, 25, 0.50, 6.25, null, 1),
  ('anthropic', 'claude-opus-4-8', 5, 25, 0.50, 6.25, null, 1),
  ('anthropic', 'claude-sonnet-5-5', 2, 10, 0.10, 2.50, null, 1),
  ('anthropic', 'claude-sonnet-5', 2, 10, 0.20, 2.50, null, 1),
  ('anthropic', 'claude-haiku-5-5', 0.10, 0.50, 0.01, 0.125, 100000, 5);

-- ---------------------------------------------------------------- credits
create table public.ai_credit_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Monthly free allowance: resets each month, never carries over.
  free_balance bigint not null default 0 check (free_balance >= 0),
  -- Bought or granted credits: never expire.
  paid_balance bigint not null default 0 check (paid_balance >= 0),
  -- Credits held for calls in flight.
  held bigint not null default 0 check (held >= 0),
  allowance_month date,
  -- Per-user overrides of the default limits (null = use ai_settings).
  daily_limit_usd numeric(12, 4) check (daily_limit_usd >= 0),
  monthly_limit_usd numeric(12, 4) check (monthly_limit_usd >= 0),
  updated_at timestamptz not null default now()
);
alter table public.ai_credit_accounts enable row level security;
create policy ai_credit_accounts_read_own on public.ai_credit_accounts for select to authenticated
  using (user_id = (select auth.uid()));

create table public.ai_credit_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('allowance', 'expire', 'usage', 'purchase', 'grant', 'adjust')),
  delta bigint not null,
  free_after bigint not null,
  paid_after bigint not null,
  request_id uuid,
  cost_usd numeric(14, 6),
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index ai_credit_ledger_user_idx on public.ai_credit_ledger (user_id, created_at desc);
alter table public.ai_credit_ledger enable row level security;
create policy ai_credit_ledger_read_own on public.ai_credit_ledger for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------- spend counters
-- One row per (scope, day) and (scope, month). scope = a user's id, or the
-- nil uuid for the whole platform. Only platform-funded calls are counted.
create table public.ai_spend_counters (
  scope uuid not null,
  period_kind text not null check (period_kind in ('day', 'month')),
  period_start date not null,
  spent_usd numeric(14, 6) not null default 0,
  held_usd numeric(14, 6) not null default 0,
  requests int not null default 0,
  primary key (scope, period_kind, period_start)
);
alter table public.ai_spend_counters enable row level security;

create table public.ai_spend_alerts (
  period_kind text not null check (period_kind in ('day', 'month')),
  period_start date not null,
  threshold int not null,
  spent_usd numeric(14, 6) not null,
  budget_usd numeric(14, 6) not null,
  fired_at timestamptz not null default now(),
  primary key (period_kind, period_start, threshold)
);
alter table public.ai_spend_alerts enable row level security;

-- ---------------------------------------------------------------- reservations
create table public.ai_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  mode text not null check (mode in ('platform', 'byok', 'local', 'mock')),
  provider text not null,
  model text,
  task text not null,
  session_id uuid,
  est_usd numeric(14, 6) not null default 0,
  held_credits bigint not null default 0,
  status text not null default 'active' check (status in ('active', 'settled', 'expired')),
  -- Message Batches jobs run for minutes to hours: they live longer and
  -- don't count toward the concurrency limit.
  batch boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  settled_at timestamptz
);
create index ai_reservations_user_idx on public.ai_reservations (user_id, created_at desc);
create index ai_reservations_active_idx on public.ai_reservations (expires_at) where status = 'active';
alter table public.ai_reservations enable row level security;
-- No policies: reservation ids stay on the server, so a player can't settle
-- the server's reservation early with a smaller usage.

-- ---------------------------------------------------------------- request log
alter table public.ai_requests
  add column cache_creation_tokens int,
  add column cost_usd numeric(14, 6),
  add column credits_charged bigint,
  add column cache_savings_usd numeric(14, 6),
  add column access_mode text check (access_mode in ('platform', 'byok', 'local', 'mock')),
  add column scenario_id uuid,
  add column reservation_id uuid,
  add column batch boolean not null default false;
create index ai_requests_created_idx on public.ai_requests (created_at desc);
drop policy if exists ai_requests_insert_own on public.ai_requests;

-- ---------------------------------------------------------------- helpers
create or replace function public.ai_platform_scope() returns uuid language sql immutable as $$
  select '00000000-0000-0000-0000-000000000000'::uuid
$$;

-- Cost in USD of one call, from the price table.
create or replace function public.ai_price_usage(
  p_provider text, p_model text, p_input bigint, p_output bigint, p_cache_read bigint, p_cache_write bigint, p_batch boolean
) returns numeric language plpgsql stable security definer set search_path = public as $$
declare
  pr public.ai_model_prices;
  mult numeric := 1;
  cost numeric;
begin
  select * into pr from public.ai_model_prices where provider = p_provider and model = p_model;
  if not found then
    -- Unknown model: the provider's most expensive rates.
    select p_provider, coalesce(p_model, '?'), max(input_usd_per_mtok), max(output_usd_per_mtok), max(cache_read_usd_per_mtok),
           max(cache_write_usd_per_mtok), min(batch_discount), null::int, 1::numeric, now()
      into pr from public.ai_model_prices where provider = p_provider;
    if pr.input_usd_per_mtok is null then return 0; end if;
  end if;
  if pr.long_prompt_threshold is not null
     and coalesce(p_input, 0) + coalesce(p_cache_read, 0) + coalesce(p_cache_write, 0) > pr.long_prompt_threshold then
    mult := pr.long_prompt_multiplier;
  end if;
  cost := (coalesce(p_input, 0) * pr.input_usd_per_mtok
         + coalesce(p_output, 0) * pr.output_usd_per_mtok
         + coalesce(p_cache_read, 0) * pr.cache_read_usd_per_mtok
         + coalesce(p_cache_write, 0) * pr.cache_write_usd_per_mtok) * mult / 1000000.0;
  if p_batch then cost := cost * (1 - pr.batch_discount); end if;
  return round(cost, 6);
end $$;

-- What caching saved on one call (reads at the cache price instead of the
-- input price, minus the write premium). Negative when a write never paid off.
create or replace function public.ai_cache_savings(p_provider text, p_model text, p_cache_read bigint, p_cache_write bigint)
returns numeric language plpgsql stable security definer set search_path = public as $$
declare pr public.ai_model_prices;
begin
  select * into pr from public.ai_model_prices where provider = p_provider and model = p_model;
  if not found then return 0; end if;
  return round((coalesce(p_cache_read, 0) * (pr.input_usd_per_mtok - pr.cache_read_usd_per_mtok)
              - coalesce(p_cache_write, 0) * (pr.cache_write_usd_per_mtok - pr.input_usd_per_mtok)) / 1000000.0, 6);
end $$;

create or replace function public.ai_bump_counter(p_scope uuid, p_spent numeric, p_held numeric, p_requests int)
returns void language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'utc')::date; m date := date_trunc('month', now() at time zone 'utc')::date;
begin
  insert into public.ai_spend_counters as c (scope, period_kind, period_start, spent_usd, held_usd, requests)
  values (p_scope, 'day', d, p_spent, greatest(p_held, 0), p_requests), (p_scope, 'month', m, p_spent, greatest(p_held, 0), p_requests)
  on conflict (scope, period_kind, period_start) do update
    set spent_usd = c.spent_usd + excluded.spent_usd,
        held_usd = greatest(c.held_usd + p_held, 0),
        requests = c.requests + excluded.requests;
end $$;

create or replace function public.ai_counter(p_scope uuid, p_kind text)
returns public.ai_spend_counters language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c from public.ai_spend_counters c where c.scope = p_scope and c.period_kind = p_kind
       and c.period_start = case when p_kind = 'day' then (now() at time zone 'utc')::date
                                 else date_trunc('month', now() at time zone 'utc')::date end),
    row(p_scope, p_kind, null, 0, 0, 0)::public.ai_spend_counters);
$$;

-- Locks and returns a player's credit account, granting this month's free
-- allowance first (and expiring last month's unused free credits).
create or replace function public.ai_account_for_update(p_user uuid)
returns public.ai_credit_accounts language plpgsql security definer set search_path = public as $$
declare
  acc public.ai_credit_accounts;
  s public.ai_settings;
  this_month date := date_trunc('month', now() at time zone 'utc')::date;
begin
  insert into public.ai_credit_accounts (user_id) values (p_user) on conflict do nothing;
  select * into acc from public.ai_credit_accounts where user_id = p_user for update;
  if acc.allowance_month is distinct from this_month then
    select * into s from public.ai_settings;
    if acc.free_balance > 0 then
      insert into public.ai_credit_ledger (user_id, kind, delta, free_after, paid_after, note)
      values (p_user, 'expire', -acc.free_balance, 0, acc.paid_balance, 'unused free credits from last month');
    end if;
    update public.ai_credit_accounts
       set free_balance = s.free_monthly_credits, allowance_month = this_month, updated_at = now()
     where user_id = p_user returning * into acc;
    if s.free_monthly_credits > 0 then
      insert into public.ai_credit_ledger (user_id, kind, delta, free_after, paid_after, note)
      values (p_user, 'allowance', s.free_monthly_credits, acc.free_balance, acc.paid_balance, 'monthly free allowance');
    end if;
  end if;
  return acc;
end $$;

-- Reservations whose server never settled them (crash, timeout) are charged
-- at their worst-case estimate: the call may have run.
create or replace function public.ai_expire_stale(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.ai_reservations;
begin
  for r in select * from public.ai_reservations
            where user_id = p_user and status = 'active' and expires_at < now() for update skip locked loop
    perform public.ai_finish_reservation(r, r.est_usd, 'expired');
  end loop;
end $$;

-- Releases a reservation's hold and charges the real cost (platform mode).
-- Returns the credits actually charged.
create or replace function public.ai_finish_reservation(r public.ai_reservations, p_cost numeric, p_status text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  acc public.ai_credit_accounts;
  s public.ai_settings;
  want bigint;
  from_free bigint;
  from_paid bigint;
  admin boolean := exists (select 1 from public.ai_admins where user_id = r.user_id);
begin
  update public.ai_reservations set status = p_status, settled_at = now() where id = r.id;
  if r.mode <> 'platform' then return 0; end if;
  select * into s from public.ai_settings;
  select * into acc from public.ai_credit_accounts where user_id = r.user_id for update;
  want := case when admin then 0 else ceil(greatest(p_cost, 0) * s.credits_per_usd)::bigint end;
  -- Never below zero: charge what the balance holds. The reservation already
  -- checked the balance covered the worst case, so this only bites when a
  -- call ran far over its estimate.
  from_free := least(want, acc.free_balance);
  from_paid := least(want - from_free, acc.paid_balance);
  update public.ai_credit_accounts
     set free_balance = free_balance - from_free,
         paid_balance = paid_balance - from_paid,
         held = greatest(held - r.held_credits, 0),
         updated_at = now()
   where user_id = r.user_id returning * into acc;
  if from_free + from_paid > 0 then
    insert into public.ai_credit_ledger (user_id, kind, delta, free_after, paid_after, request_id, cost_usd, note)
    values (r.user_id, 'usage', -(from_free + from_paid), acc.free_balance, acc.paid_balance, r.id, p_cost,
            r.task || case when from_free + from_paid < want then format(' (%s credits uncollected)', want - from_free - from_paid) else '' end);
  end if;
  perform public.ai_bump_counter(public.ai_platform_scope(), p_cost, -r.est_usd, 1);
  perform public.ai_bump_counter(r.user_id, p_cost, -r.est_usd, 1);
  return from_free + from_paid;
end $$;

-- ---------------------------------------------------------------- reserve
create or replace function public.ai_reserve(
  p_mode text, p_provider text, p_model text, p_task text, p_session_id uuid, p_est_usd numeric, p_batch boolean default false
) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  s public.ai_settings;
  acc public.ai_credit_accounts;
  admin boolean;
  est numeric := greatest(coalesce(p_est_usd, 0), 0);
  need bigint := 0;
  pday public.ai_spend_counters; pmonth public.ai_spend_counters;
  uday public.ai_spend_counters; umonth public.ai_spend_counters;
  recent int;
  active int;
  rid uuid;
  reject text := null;
  msg text;
  retry int := null;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_mode not in ('platform', 'byok', 'local', 'mock') then raise exception 'unknown AI mode %', p_mode; end if;
  select * into s from public.ai_settings;
  admin := public.is_ai_admin();

  -- One player's requests queue here (row lock), so parallel tabs, devices
  -- or sessions see each other's holds.
  acc := public.ai_account_for_update(uid);
  perform public.ai_expire_stale(uid);
  select * into acc from public.ai_credit_accounts where user_id = uid;

  select count(*) into recent from public.ai_reservations where user_id = uid and created_at > now() - interval '1 minute';
  select count(*) into active from public.ai_reservations where user_id = uid and status = 'active' and not batch;
  if recent >= s.rate_limit_per_minute then
    reject := 'rate_limited'; retry := 60;
    msg := 'Too many AI requests. Wait a minute and try again.';
  elsif active >= s.max_concurrent_per_user then
    reject := 'busy'; retry := 10;
    msg := 'Another AI request of yours is still running. Try again when it finishes.';
  elsif p_mode = 'platform' then
    -- The whole platform's budget: one platform request at a time passes this check.
    perform pg_advisory_xact_lock(hashtext('animeverse.ai_platform_budget'));
    pday := public.ai_counter(public.ai_platform_scope(), 'day');
    pmonth := public.ai_counter(public.ai_platform_scope(), 'month');
    uday := public.ai_counter(uid, 'day');
    umonth := public.ai_counter(uid, 'month');
    need := ceil(est * s.credits_per_usd)::bigint;
    if s.platform_paused then
      reject := 'paused';
      msg := 'Hosted AI is paused right now. You can keep playing with your own API key or a local model (Settings → Storyteller).';
    elsif pday.spent_usd + pday.held_usd + est > s.daily_budget_usd then
      reject := 'platform_budget';
      msg := 'Hosted AI has reached today''s budget. It resets at midnight UTC. Your own API key or a local model still work.';
    elsif pmonth.spent_usd + pmonth.held_usd + est > s.monthly_budget_usd then
      reject := 'platform_budget';
      msg := 'Hosted AI has reached this month''s budget. Your own API key or a local model still work.';
    elsif not admin and (select count(*) from public.ai_requests where owner_id = uid and access_mode = 'platform'
                           and status <> 'rate_limited' and created_at > now() - interval '1 day') >= s.user_daily_request_limit then
      reject := 'user_limit';
      msg := 'You''ve reached today''s limit for hosted AI turns. It resets within 24 hours.';
    elsif not admin and uday.spent_usd + uday.held_usd + est > coalesce(acc.daily_limit_usd, s.user_daily_limit_usd) then
      reject := 'user_limit';
      msg := 'You''ve reached today''s hosted AI allowance. It resets at midnight UTC, or use your own API key or a local model.';
    elsif not admin and umonth.spent_usd + umonth.held_usd + est > coalesce(acc.monthly_limit_usd, s.user_monthly_limit_usd) then
      reject := 'user_limit';
      msg := 'You''ve reached this month''s hosted AI allowance. Use your own API key or a local model to keep playing.';
    elsif not admin and acc.free_balance + acc.paid_balance - acc.held < need then
      reject := 'credits';
      msg := format('Not enough AI credits for this request (needs up to %s, you have %s).', need, greatest(acc.free_balance + acc.paid_balance - acc.held, 0));
    end if;
  end if;

  if reject is not null then
    insert into public.ai_requests (owner_id, session_id, task, provider, model, status, attempts, access_mode, error)
    values (uid, p_session_id, p_task, p_provider, p_model, 'rate_limited', 0, p_mode, reject);
    return jsonb_build_object('ok', false, 'code', reject, 'message', msg, 'retry_after_s', retry);
  end if;

  if p_mode <> 'platform' then need := 0; end if;
  insert into public.ai_reservations (user_id, mode, provider, model, task, session_id, est_usd, held_credits, batch, expires_at)
  values (uid, p_mode, p_provider, p_model, p_task, p_session_id, case when p_mode = 'platform' then est else 0 end,
          case when admin then 0 else need end, coalesce(p_batch, false),
          now() + case when coalesce(p_batch, false) then interval '25 hours' else interval '10 minutes' end)
  returning id into rid;
  if p_mode = 'platform' then
    update public.ai_credit_accounts set held = held + case when admin then 0 else need end, updated_at = now() where user_id = uid;
    perform public.ai_bump_counter(public.ai_platform_scope(), 0, est, 0);
    perform public.ai_bump_counter(uid, 0, est, 0);
  end if;
  return jsonb_build_object('ok', true, 'reservation_id', rid, 'held_credits', need);
end $$;

-- ---------------------------------------------------------------- settle
create or replace function public.ai_settle(
  p_reservation uuid, p_status text, p_model text, p_attempts int,
  p_input bigint, p_output bigint, p_cache_read bigint, p_cache_write bigint,
  p_latency_ms int, p_error text, p_batch boolean default false
) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r public.ai_reservations;
  s public.ai_settings;
  cost numeric;
  savings numeric;
  credits bigint := 0;
  model text;
  scen uuid;
  alerts jsonb := '[]'::jsonb;
  t int;
  c public.ai_spend_counters;
  budget numeric;
  kind text;
  fired record;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if p_status not in ('ok', 'error', 'invalid_output', 'refused', 'rate_limited') then raise exception 'bad status %', p_status; end if;
  -- Lock the account first (same order as ai_reserve) to avoid deadlocks.
  perform 1 from public.ai_credit_accounts where user_id = uid for update;
  select * into r from public.ai_reservations where id = p_reservation and user_id = uid and status = 'active' for update;
  if not found then raise exception 'reservation not found or already settled' using errcode = 'P0002'; end if;
  select * into s from public.ai_settings;
  model := coalesce(nullif(p_model, ''), r.model);
  cost := public.ai_price_usage(r.provider, model, p_input, p_output, p_cache_read, p_cache_write, coalesce(p_batch, false));
  savings := public.ai_cache_savings(r.provider, model, p_cache_read, p_cache_write);
  if r.mode = 'platform' then
    -- A caller can only overstate its own usage up to twice its reserved estimate.
    cost := least(cost, greatest(r.est_usd * 2, 0.01));
    credits := public.ai_finish_reservation(r, cost, 'settled');
  else
    perform public.ai_finish_reservation(r, 0, 'settled');
  end if;
  if r.session_id is not null then
    select scenario_id into scen from public.story_sessions where id = r.session_id and owner_id = uid;
  end if;
  insert into public.ai_requests (owner_id, session_id, task, provider, model, status, attempts, input_tokens, output_tokens,
                                  cache_read_tokens, cache_creation_tokens, latency_ms, error, cost_usd, credits_charged,
                                  cache_savings_usd, access_mode, scenario_id, reservation_id, batch)
  values (uid, r.session_id, r.task, r.provider, model, p_status, coalesce(p_attempts, 1), p_input, p_output,
          p_cache_read, p_cache_write, p_latency_ms, left(p_error, 500), cost, credits, savings, r.mode, scen, r.id,
          coalesce(p_batch, false));

  if r.mode = 'platform' then
    foreach kind in array array['day', 'month'] loop
      c := public.ai_counter(public.ai_platform_scope(), kind);
      budget := case when kind = 'day' then s.daily_budget_usd else s.monthly_budget_usd end;
      if budget > 0 then
        foreach t in array s.alert_thresholds loop
          if c.spent_usd >= budget * t / 100.0 then
            for fired in
              insert into public.ai_spend_alerts (period_kind, period_start, threshold, spent_usd, budget_usd)
              values (kind, case when kind = 'day' then (now() at time zone 'utc')::date
                                 else date_trunc('month', now() at time zone 'utc')::date end, t, c.spent_usd, budget)
              on conflict do nothing
              returning period_kind, threshold, spent_usd, budget_usd
            loop
              alerts := alerts || jsonb_build_object('period', fired.period_kind, 'threshold', fired.threshold,
                                                     'spent_usd', fired.spent_usd, 'budget_usd', fired.budget_usd);
            end loop;
          end if;
        end loop;
      end if;
    end loop;
  end if;
  return jsonb_build_object('cost_usd', cost, 'credits', credits, 'cache_savings_usd', savings, 'alerts', alerts);
end $$;

-- ---------------------------------------------------------------- player view
create or replace function public.ai_my_credits()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  acc public.ai_credit_accounts;
  s public.ai_settings;
begin
  if uid is null then raise exception 'not signed in' using errcode = '42501'; end if;
  acc := public.ai_account_for_update(uid);
  select * into s from public.ai_settings;
  return jsonb_build_object(
    'free', acc.free_balance, 'paid', acc.paid_balance, 'held', acc.held,
    'free_monthly', s.free_monthly_credits, 'credits_per_usd', s.credits_per_usd,
    'paused', s.platform_paused, 'is_admin', public.is_ai_admin(),
    'month_spent_usd', (public.ai_counter(uid, 'month')).spent_usd,
    'month_limit_usd', coalesce(acc.monthly_limit_usd, s.user_monthly_limit_usd),
    'day_spent_usd', (public.ai_counter(uid, 'day')).spent_usd,
    'day_limit_usd', coalesce(acc.daily_limit_usd, s.user_daily_limit_usd));
end $$;

-- ---------------------------------------------------------------- admin
create or replace function public.ai_require_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_ai_admin() then raise exception 'admins only' using errcode = '42501'; end if;
end $$;

create or replace function public.ai_admin_overview(p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  s public.ai_settings;
  month_start timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc';
  since timestamptz := now() - make_interval(days => greatest(least(p_days, 366), 1));
  out jsonb;
begin
  perform public.ai_require_admin();
  select * into s from public.ai_settings;
  select jsonb_build_object(
    'settings', to_jsonb(s),
    'month', jsonb_build_object(
      'spent_usd', (public.ai_counter(public.ai_platform_scope(), 'month')).spent_usd,
      'held_usd', (public.ai_counter(public.ai_platform_scope(), 'month')).held_usd,
      'requests', (public.ai_counter(public.ai_platform_scope(), 'month')).requests),
    'today', jsonb_build_object(
      'spent_usd', (public.ai_counter(public.ai_platform_scope(), 'day')).spent_usd,
      'held_usd', (public.ai_counter(public.ai_platform_scope(), 'day')).held_usd,
      'requests', (public.ai_counter(public.ai_platform_scope(), 'day')).requests),
    'totals', (
      select jsonb_build_object(
        'requests', count(*),
        'failed', count(*) filter (where status <> 'ok'),
        'input_tokens', coalesce(sum(input_tokens), 0),
        'output_tokens', coalesce(sum(output_tokens), 0),
        'cache_read_tokens', coalesce(sum(cache_read_tokens), 0),
        'cache_creation_tokens', coalesce(sum(cache_creation_tokens), 0),
        'cost_usd', coalesce(sum(cost_usd), 0),
        'platform_cost_usd', coalesce(sum(cost_usd) filter (where access_mode = 'platform'), 0),
        'cache_savings_usd', coalesce(sum(cache_savings_usd), 0),
        -- Batch calls cost half; what they saved equals what they cost.
        'batch_savings_usd', coalesce(sum(cost_usd) filter (where batch), 0),
        'rejected', (select count(*) from public.ai_requests where created_at >= month_start and status = 'rate_limited'))
      from public.ai_requests where created_at >= month_start and status <> 'rate_limited'),
    'daily', coalesce((
      select jsonb_agg(d order by d->>'day') from (
        select jsonb_build_object('day', period_start, 'spent_usd', spent_usd, 'requests', requests) d
        from public.ai_spend_counters where scope = public.ai_platform_scope() and period_kind = 'day' and period_start >= since::date) x), '[]'),
    'by_mode', coalesce((
      select jsonb_agg(jsonb_build_object('mode', access_mode, 'requests', n, 'cost_usd', cost, 'output_tokens', outt) order by cost desc)
      from (select coalesce(access_mode, 'unknown') access_mode, count(*) n, coalesce(sum(cost_usd), 0) cost, coalesce(sum(output_tokens), 0) outt
            from public.ai_requests where created_at >= month_start and status <> 'rate_limited' group by 1) x), '[]'),
    'by_model', coalesce((
      select jsonb_agg(jsonb_build_object('provider', provider, 'model', model, 'requests', n, 'cost_usd', cost,
                                          'input_tokens', it, 'output_tokens', outt, 'cache_read_tokens', cr, 'cache_creation_tokens', cw) order by n desc)
      from (select provider, coalesce(model, '?') model, count(*) n, coalesce(sum(cost_usd), 0) cost, coalesce(sum(input_tokens), 0) it,
                   coalesce(sum(output_tokens), 0) outt, coalesce(sum(cache_read_tokens), 0) cr, coalesce(sum(cache_creation_tokens), 0) cw
            from public.ai_requests where created_at >= month_start and status <> 'rate_limited' group by 1, 2) x), '[]'),
    'by_task', coalesce((
      select jsonb_agg(jsonb_build_object('task', task, 'requests', n, 'cost_usd', cost, 'avg_output_tokens', avgout,
                                          'cache_read_tokens', cr, 'input_tokens', it) order by cost desc)
      from (select task, count(*) n, coalesce(sum(cost_usd), 0) cost, round(avg(output_tokens)) avgout,
                   coalesce(sum(cache_read_tokens), 0) cr, coalesce(sum(input_tokens), 0) it
            from public.ai_requests where created_at >= month_start and status <> 'rate_limited' group by 1) x), '[]'),
    'by_task_model', coalesce((
      select jsonb_agg(jsonb_build_object('task', task, 'provider', provider, 'model', model, 'requests', n, 'cost_usd', cost,
                                          'input_tokens', it, 'output_tokens', outt, 'cache_read_tokens', cr, 'cache_creation_tokens', cw))
      from (select task, provider, coalesce(model, '?') model, count(*) n, coalesce(sum(cost_usd), 0) cost, coalesce(sum(input_tokens), 0) it,
                   coalesce(sum(output_tokens), 0) outt, coalesce(sum(cache_read_tokens), 0) cr, coalesce(sum(cache_creation_tokens), 0) cw
            from public.ai_requests where created_at >= month_start and status <> 'rate_limited' and access_mode = 'platform'
            group by 1, 2, 3) x), '[]'),
    'top_scenarios', coalesce((
      select jsonb_agg(jsonb_build_object('scenario_id', scenario_id, 'title', title, 'requests', n, 'cost_usd', cost) order by cost desc)
      from (select r.scenario_id, coalesce(max(sc.title), '(deleted scenario)') title, count(*) n, coalesce(sum(r.cost_usd), 0) cost
            from public.ai_requests r left join public.scenarios sc on sc.id = r.scenario_id
            where r.created_at >= month_start and r.scenario_id is not null and r.status <> 'rate_limited'
            group by r.scenario_id order by cost desc limit 10) x), '[]'),
    'top_users', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', owner_id, 'email', email, 'display_name', display_name, 'requests', n,
                                          'cost_usd', cost, 'platform_cost_usd', pcost,
                                          'free_balance', free_balance, 'paid_balance', paid_balance) order by cost desc)
      from (select r.owner_id, max(u.email) email, max(p.display_name) display_name, count(*) n, coalesce(sum(r.cost_usd), 0) cost,
                   coalesce(sum(r.cost_usd) filter (where r.access_mode = 'platform'), 0) pcost,
                   max(a.free_balance) free_balance, max(a.paid_balance) paid_balance
            from public.ai_requests r
            left join auth.users u on u.id = r.owner_id
            left join public.profiles p on p.id = r.owner_id
            left join public.ai_credit_accounts a on a.user_id = r.owner_id
            where r.created_at >= month_start and r.status <> 'rate_limited'
            group by r.owner_id order by cost desc limit 25) x), '[]'),
    'alerts', coalesce((select jsonb_agg(to_jsonb(a) order by a.fired_at desc) from (select * from public.ai_spend_alerts order by fired_at desc limit 20) a), '[]'),
    'prices', coalesce((select jsonb_agg(to_jsonb(p) order by p.provider, p.input_usd_per_mtok desc) from public.ai_model_prices p), '[]')
  ) into out;
  return out;
end $$;

create or replace function public.ai_admin_update_settings(p jsonb)
returns public.ai_settings language plpgsql volatile security definer set search_path = public as $$
declare s public.ai_settings;
begin
  perform public.ai_require_admin();
  update public.ai_settings set
    platform_paused = coalesce((p->>'platform_paused')::boolean, platform_paused),
    pause_reason = case when p ? 'pause_reason' then p->>'pause_reason' else pause_reason end,
    daily_budget_usd = coalesce((p->>'daily_budget_usd')::numeric, daily_budget_usd),
    monthly_budget_usd = coalesce((p->>'monthly_budget_usd')::numeric, monthly_budget_usd),
    user_daily_limit_usd = coalesce((p->>'user_daily_limit_usd')::numeric, user_daily_limit_usd),
    user_monthly_limit_usd = coalesce((p->>'user_monthly_limit_usd')::numeric, user_monthly_limit_usd),
    user_daily_request_limit = coalesce((p->>'user_daily_request_limit')::int, user_daily_request_limit),
    credits_per_usd = coalesce((p->>'credits_per_usd')::int, credits_per_usd),
    free_monthly_credits = coalesce((p->>'free_monthly_credits')::bigint, free_monthly_credits),
    rate_limit_per_minute = coalesce((p->>'rate_limit_per_minute')::int, rate_limit_per_minute),
    max_concurrent_per_user = coalesce((p->>'max_concurrent_per_user')::int, max_concurrent_per_user),
    max_output_tokens = coalesce((p->>'max_output_tokens')::int, max_output_tokens),
    alert_thresholds = coalesce((select array_agg(x::int order by x::int) from jsonb_array_elements_text(p->'alert_thresholds') x), alert_thresholds),
    model_routing = coalesce(p->'model_routing', model_routing),
    batch_background = coalesce((p->>'batch_background')::boolean, batch_background),
    updated_at = now(), updated_by = auth.uid()
  returning * into s;
  return s;
end $$;

create or replace function public.ai_admin_upsert_price(
  p_provider text, p_model text, p_input numeric, p_output numeric, p_cache_read numeric, p_cache_write numeric
) returns void language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.ai_require_admin();
  insert into public.ai_model_prices (provider, model, input_usd_per_mtok, output_usd_per_mtok, cache_read_usd_per_mtok, cache_write_usd_per_mtok)
  values (p_provider, p_model, p_input, p_output, p_cache_read, p_cache_write)
  on conflict (provider, model) do update set
    input_usd_per_mtok = excluded.input_usd_per_mtok, output_usd_per_mtok = excluded.output_usd_per_mtok,
    cache_read_usd_per_mtok = excluded.cache_read_usd_per_mtok, cache_write_usd_per_mtok = excluded.cache_write_usd_per_mtok,
    updated_at = now();
end $$;

-- Grants (positive) or removes (negative) bought/granted credits. Removing
-- stops at zero. p_user: the player's id or email. kind: 'grant' | 'purchase' | 'adjust'.
create or replace function public.ai_admin_adjust_credits(p_user text, p_delta bigint, p_kind text, p_note text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare acc public.ai_credit_accounts; applied bigint; target uuid;
begin
  perform public.ai_require_admin();
  if p_kind not in ('grant', 'purchase', 'adjust') then raise exception 'bad kind %', p_kind; end if;
  select id into target from auth.users
   where id::text = trim(p_user) or lower(email) = lower(trim(p_user)) limit 1;
  if target is null then raise exception 'no such player: %', p_user using errcode = 'P0002'; end if;
  acc := public.ai_account_for_update(target);
  applied := greatest(p_delta, -acc.paid_balance);
  update public.ai_credit_accounts set paid_balance = paid_balance + applied, updated_at = now()
   where user_id = target returning * into acc;
  insert into public.ai_credit_ledger (user_id, kind, delta, free_after, paid_after, note, created_by)
  values (target, p_kind, applied, acc.free_balance, acc.paid_balance, p_note, auth.uid());
  return jsonb_build_object('user_id', target, 'applied', applied, 'paid_balance', acc.paid_balance, 'free_balance', acc.free_balance);
end $$;

create or replace function public.ai_admin_set_user_limits(p_user uuid, p_daily numeric, p_monthly numeric)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.ai_require_admin();
  perform public.ai_account_for_update(p_user);
  update public.ai_credit_accounts set daily_limit_usd = p_daily, monthly_limit_usd = p_monthly, updated_at = now() where user_id = p_user;
end $$;

-- ---------------------------------------------------------------- quotas (compat)
-- The old per-call count: platform calls only (local and own-key calls cost
-- the platform nothing).
create or replace function public.recent_ai_request_count(window_seconds int)
returns int language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.ai_requests
  where owner_id = auth.uid() and status <> 'rate_limited' and provider <> 'local'
    and coalesce(access_mode, 'platform') = 'platform'
    and created_at > now() - make_interval(secs => window_seconds);
$$;

-- ---------------------------------------------------------------- privileges
-- Internal helpers: not callable through the API.
revoke execute on function public.ai_price_usage(text, text, bigint, bigint, bigint, bigint, boolean) from public, anon, authenticated;
revoke execute on function public.ai_cache_savings(text, text, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.ai_bump_counter(uuid, numeric, numeric, int) from public, anon, authenticated;
revoke execute on function public.ai_counter(uuid, text) from public, anon, authenticated;
revoke execute on function public.ai_account_for_update(uuid) from public, anon, authenticated;
revoke execute on function public.ai_expire_stale(uuid) from public, anon, authenticated;
revoke execute on function public.ai_finish_reservation(public.ai_reservations, numeric, text) from public, anon, authenticated;
-- API functions: signed-in players (each checks auth.uid() / admin itself).
revoke execute on function public.ai_reserve(text, text, text, text, uuid, numeric, boolean) from public, anon;
revoke execute on function public.ai_settle(uuid, text, text, int, bigint, bigint, bigint, bigint, int, text, boolean) from public, anon;
revoke execute on function public.ai_my_credits() from public, anon;
revoke execute on function public.ai_admin_overview(int) from public, anon;
revoke execute on function public.ai_admin_update_settings(jsonb) from public, anon;
revoke execute on function public.ai_admin_upsert_price(text, text, numeric, numeric, numeric, numeric) from public, anon;
revoke execute on function public.ai_admin_adjust_credits(text, bigint, text, text) from public, anon;
revoke execute on function public.ai_admin_set_user_limits(uuid, numeric, numeric) from public, anon;
grant execute on function public.ai_reserve(text, text, text, text, uuid, numeric, boolean) to authenticated;
grant execute on function public.ai_settle(uuid, text, text, int, bigint, bigint, bigint, bigint, int, text, boolean) to authenticated;
grant execute on function public.ai_my_credits() to authenticated;
grant execute on function public.is_ai_admin() to authenticated;
grant execute on function public.ai_admin_overview(int) to authenticated;
grant execute on function public.ai_admin_update_settings(jsonb) to authenticated;
grant execute on function public.ai_admin_upsert_price(text, text, numeric, numeric, numeric, numeric) to authenticated;
grant execute on function public.ai_admin_adjust_credits(text, bigint, text, text) to authenticated;
grant execute on function public.ai_admin_set_user_limits(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- own API keys
-- Player-supplied provider keys, encrypted by the app server (AES-256-GCM
-- with AI_KEY_ENCRYPTION_SECRET, bound to the owner's id) before they reach
-- the database. The ciphertext is useless without the server's secret, and
-- the browser never receives it: the app only reads the hint.
create table public.user_ai_credentials (
  owner_id uuid not null references auth.users (id) on delete cascade,
  provider text not null check (provider in ('anthropic')),
  ciphertext text not null,
  key_hint text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  primary key (owner_id, provider)
);
alter table public.user_ai_credentials enable row level security;
create policy user_ai_credentials_owner on public.user_ai_credentials for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------- batch jobs
-- Background work sent to the Message Batches API (half price, results within
-- 24 hours). The app collects results on the player's next request.
create table public.ai_batch_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid references public.story_sessions (id) on delete cascade,
  task text not null,
  provider_batch_id text not null,
  reservation_id uuid not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'submitted' check (status in ('submitted', 'done', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index ai_batch_jobs_pending_idx on public.ai_batch_jobs (owner_id, created_at) where status = 'submitted';
alter table public.ai_batch_jobs enable row level security;
create policy ai_batch_jobs_owner on public.ai_batch_jobs for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
