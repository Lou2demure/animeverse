# AI costs

Stories never use AI. The only thing that can is the optional **Describe with AI** button on a character's artwork (`analyze_reference_image`). There are no AI settings, usage figures, credits or keys anywhere in the app: since 2026-12-24 the AI sections of Settings, the `/admin/ai` dashboard and "use my own API key" are gone.

**To turn it off:** remove the Anthropic keys from the server's environment. The button then answers with a demo text.

## What still protects the budget

Every call goes through `AIOrchestrator.run()`: reserve, call, settle. `ai_reserve()` and `ai_settle()` (Postgres, migration 0021) hold the call's worst-case cost and refuse it when a limit in `public.ai_settings` would be passed. If the database can't be reached, the call is refused.

| Column in `ai_settings` | Default |
|---|---|
| `daily_budget_usd`, `monthly_budget_usd` | $2 and $20 for the whole site |
| `user_daily_limit_usd`, `user_monthly_limit_usd` | $0.50 and $3 per person |
| `free_monthly_credits` | 1,000 (= $1) per person |
| `rate_limit_per_minute`, `max_concurrent_per_user` | 10 and 2 |
| `max_output_tokens` | 16,000 |
| `platform_paused` | false; true refuses every call |

Change them in the Supabase SQL editor, for example `update public.ai_settings set monthly_budget_usd = 5;`. Also set a spend limit on the key's workspace in the Claude Console. `AI_ALERT_WEBHOOK_URL` (optional) gets a message at 50, 80 and 100% of the budget.

## Data that stays

The tables of migration 0021 (`ai_requests` with the history of the old storyteller, `ai_credit_accounts`, `ai_credit_ledger`, `ai_admins`, `user_ai_credentials`, …) and their functions were left alone. The app only uses `ai_reserve`, `ai_settle`, `ai_settings` and `ai_model_prices`.
