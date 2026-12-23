# AI costs: controls, access modes and credits

> **Since 2026-12-23 stories don't use AI at all**, so none of this applies to writing or playing. The only AI left is the optional "Describe with AI" button on character art, and these controls still guard it. Sections 1 and 2 mention story turns, memory upkeep, the batch API and background models: that code was removed, and past rows stay visible on the dashboard.

Goal: hosted AI (the platform's own Anthropic account) can never cost more than
the budgets you set, while players who bring their own key or run a local model
can play as much as they like at no cost to you.

## 1. Audit of the previous integration (before migration 21)

| Area | What it did | Risk |
|---|---|---|
| Key handling | `ANTHROPIC_API_KEY` read server-side only, never sent to the browser | OK. One key for every environment, so local testing spent production money. |
| Limits | 30 calls/min per user **in memory, per server instance**; 400 calls/day per user counted from `ai_requests` | On Vercel each instance has its own counter, so the per-minute limit didn't hold. The daily check ran *before* the call with no lock, so parallel tabs could all pass it. Limits counted calls, not dollars: an expensive call cost the same quota as a cheap one. |
| Platform cap | None | No daily or monthly ceiling on total spend. |
| Usage log | `ai_requests` rows, written by the player's own session | Players could insert rows directly (RLS allowed it). No cost, no cache-write tokens. |
| Output | `narrate_turn` up to 16,000 tokens at high effort on Opus 5.5 | Worst case ≈ $0.33 per turn. |
| Models | Every task on `AI_MODEL` (Opus 5.5) | Memory upkeep ran on the most expensive model. |
| Caching | System prompt and tool schema cached | The story's world, cast and art catalog (most of each turn's input) was re-sent at full price every turn. |
| Memory | Running summary every 6 turns, persistent per-character memories, keyword/importance retrieval, consolidation of old memories | Already in place and kept as is. |

## 2. How it works now

Every model call goes through `AIOrchestrator.run()` → **reserve** → provider
call → **settle**, once per attempt (retries are charged too).

- `ai_reserve()` (Postgres, `security definer`) locks the player's credit
  account row, so concurrent requests from any tab, device or server instance
  queue there. It refuses with a clear message when:
  - hosted AI is paused;
  - today's or this month's platform budget would be exceeded by the call's
    *worst case* (all input uncached + full `max_tokens` of output);
  - the player's daily or monthly dollar limit, or daily call limit, would be exceeded;
  - the player's credits don't cover the worst case;
  - the player made too many requests in the last minute, or already has too many running.

  On success it holds the worst case against the budgets and the credits.
- `ai_settle()` prices the real token usage from `ai_model_prices` (input,
  output, cache reads, cache writes, batch discount, long-prompt rates),
  releases the hold, charges credits (free allowance first, never below
  zero), writes the `ai_requests` row and fires spending alerts.
- A reservation the server never settles (crash, timeout) expires after
  10 minutes and is charged at its estimate.
- If the database can't be reached, hosted calls are refused (fail closed).
  Own-key and local calls go ahead.

Players can't bypass any of this: the functions use `auth.uid()`, players
can't read or write reservations, counters or other players' data, can't
insert `ai_requests` rows any more, and can't change credit balances. A player
calling the functions directly gains nothing: reservation ids never leave the
server, and over-reporting is capped at twice the reserved estimate.

### Access modes

| Setting (Settings → AI image descriptions) | Mode | Who pays | Limits applied |
|---|---|---|---|
| Hosted Claude | `platform` | You (credits charged to the player) | all |
| Claude on my own API key | `byok` | The player's Anthropic account | rate + concurrency |
| Local model | `local` | Nobody (player's hardware, via Ollama, PR 7) | rate + concurrency |
| Demo storyteller | `mock` | Nobody | per-instance burst only |

Own keys are encrypted with AES-256-GCM on the server
(`AI_KEY_ENCRYPTION_SECRET`, bound to the owner's id) before they are stored
in `user_ai_credentials`. The browser only ever gets a hint (`sk-ant-…a1B2`).
Keys are checked with a free Models API call when saved. Only Anthropic keys
are supported today; the table allows more providers later.

### Credits

- 1 credit = 1/`credits_per_usd` dollars of provider cost (default 1,000 per
  dollar, so 1 credit = $0.001). Charged from actual usage, not per message.
- Every player gets `free_monthly_credits` each month (default 1,000 = $1 of
  model cost). Unused free credits expire at the month's end.
- Bought or granted credits (`paid_balance`) never expire. Admins grant or
  remove them on the dashboard; every change is in `ai_credit_ledger`.
- Balances can't go negative (database `check` constraints and the hold).
- Admins (`ai_admins`) aren't charged credits or per-player limits, but are
  still inside the platform budget and the pause switch.

There is **no subscription or payment flow yet**, on purpose: measure real
usage first. When you add one, a webhook from the payment provider calls
`ai_admin_adjust_credits(..., 'purchase', ...)` (or a service-role variant).

### Cost optimisations, and what they measured

Measured on 2026-12-17 with two real calls each (about $0.10 in total):

| Optimisation | Result |
|---|---|
| **Story prefix caching**: the world, protagonist, cast and art catalog are now a cached block (`buildTurnContextParts`), so every turn after the first reads them at the cache price. | 8,584-token prefix on Opus 5.5: first call $0.0441 (writes the cache), second call **$0.0028, 94% cheaper**. Savings appear live on the dashboard (`cache_savings_usd`, cache hit rate). The cache lives 5 minutes, so it helps while a player keeps playing. |
| **Cheaper background model**: memory upkeep (`consolidate_memories`) and other bookkeeping use `AI_BACKGROUND_MODEL` (`claude-haiku-5-5`). | A consolidation-sized call cost **$0.00007** on Haiku 5.5. The same tokens on Opus 5.5 would cost about $0.003 (40× more). The dashboard shows "cheaper models" savings: background calls repriced at the main model minus what they cost. |
| **Batch API** for background work (dashboard toggle, off by default): memory consolidation saves a plain digest at once and asks the Message Batches API (half price) for the polished summary, collected on the player's next turn. | Halves an already tiny cost (~$0.00004 per consolidation on Haiku). Worth turning on only if background work grows; the dashboard shows batch savings. |
| **Output caps**: `max_output_tokens` on the dashboard caps every call's `max_tokens` (thinking included). | Lowers the worst case each call reserves. Too low makes turns fail and retry, which costs more; the dashboard's "Avg output" per task shows real use. |
| **Model routing**: per-task model on the dashboard (wins over env vars). | E.g. move `narrate_turn` to `claude-sonnet-5-5` (half Opus's price) and compare cost and quality. |
| Summaries, persistent memory, memory retrieval | Already existed (running summary every 6 turns, per-character memories ranked by importance, recency and keyword overlap). Unchanged. |

### Admin dashboard (`/admin/ai`)

Monthly and daily hosted spend, remaining budget, money held by calls in
flight, output tokens, cache hit rate, measured savings, requests, failures
and refusals; daily spend chart; cost by access mode, player, scenario, model
and task; the pause switch; every limit and budget; model routing; credit
grants; spending alerts; the price table.

Pausing stops hosted AI only. Own keys, local models and the rest of the site
keep working.

## 3. Rolling it out

1. **Merge PR 7 first** (local storyteller), then this PR.
2. **Apply migration 21** (`supabase/migrations/20261217000021_ai_cost_controls.sql`)
   in the Supabase SQL editor or with `supabase db push`. It only adds tables,
   columns and functions; no story, character or save data is touched. Existing
   `ai_requests` rows stay (they show as "Before cost tracking" on the dashboard).
3. **Make yourself an admin** (SQL editor):
   ```sql
   insert into public.ai_admins (user_id)
   select id from auth.users where email = 'you@example.com';
   ```
4. **Review the defaults** on `/admin/ai`: $20/month and $2/day platform budget,
   $3/month and $0.50/day per player, 1,000 free credits a month, 10 requests a
   minute and 2 at once per player, alerts at 50/80/100%.
5. **Vercel environment variables**:
   - `ANTHROPIC_API_KEY_PRODUCTION` (Production) and, if you use previews,
     `ANTHROPIC_API_KEY_PREVIEW`; use `ANTHROPIC_API_KEY_DEVELOPMENT` in your
     local `.env.local`. Create each key in its own Claude Console workspace
     and set a **workspace spend limit** there as a final backstop.
   - `AI_KEY_ENCRYPTION_SECRET` (`openssl rand -base64 48`) to turn on own keys.
     Don't change it later: saved keys would stop decrypting.
   - `AI_ALERT_WEBHOOK_URL` (optional) for alerts in Slack or Discord.
6. Redeploy and run `bash scripts/smoke.sh <url>` (it now checks migration 21).

Nothing else is required: no service-role key, no cron job.
