# Security review (Phase 7, 2026-12-16)

Scope: database access rules (RLS, functions), file storage, server actions and API routes, secrets, AI usage limits. Reviewed on branch `phase-7`. Everything marked "tested" is covered by `npm run test:db` or `npm test`.

## How access is enforced

- **Every table in `public` has row-level security on**, and every policy is `to authenticated` with `owner_id = auth.uid()` (profiles: `id = auth.uid()`). Tested: `rls_test.sql` fails if any table lacks RLS or any policy is open to `anon`/`public`.
- **All database functions are `SECURITY INVOKER`**, so they run with the caller's rights and RLS applies inside them. The only `SECURITY DEFINER` function is the new-user trigger, and it pins `search_path` (tested).
- **Cross-user references are blocked by composite foreign keys** `(id, owner_id)` for stories, scenarios, assets and packs. Tested in `visuals_test.sql`, `packs_test.sql`, `story_test.sql` (user B can't read, write, branch or save user A's story).
- **Storage**: private buckets; storage policies only allow paths that start with the user's id. Files are served through `/api/files/[bucket]/[...key]`, which checks the session, whitelists the bucket, checks the key's owner prefix (no `..`), and sends a sandboxing CSP and `nosniff`. Uploads check type by content (magic bytes), size, and re-encode thumbnails.
- **The model never writes to the database.** AI output is validated with zod, then clamped and checked against the story's own ids before one RPC saves it.

## Findings and fixes

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | In production without `DEMO_SESSION_SECRET`, demo sessions were signed with a known default, so a cookie for any demo user could be forged. | **Fixed**: production now uses a random per-process secret (tested). Set `DEMO_SESSION_SECRET` so sessions survive restarts. |
| 2 | Medium | AI provider error text (which can include request details) was shown to users. | **Fixed**: users see a friendly message per error type; the raw text is only logged (tested). |
| 3 | Low | No daily cap on AI calls per user (cost risk). | **Fixed**: `AI_DAILY_LIMIT_PER_USER` (default 400), counted from `ai_requests` so it holds across server instances; rate-limited attempts don't count (tested). |
| 4 | Low | Uploads had no burst limit. | **Fixed**: 60 uploads per user per minute per instance. |
| 5 | Low | Users can call the inner turn functions (`apply_story_turn_core`, …) or write their own story tables directly with the public anon key, skipping validation. | **Accepted**: invoker rights + RLS mean this only affects the user's own data. Needed so the wrappers can call them. |
| 6 | Low | `character_states`, `character_memories` and `event_knowledge` reference `characters(id)` without the owner, so a user could store another user's character id in their own rows. | **Accepted**: no data is exposed (RLS still hides the character). Tighten with composite keys if community sharing makes ids guessable. |
| 7 | Info | Public scenarios and characters (`visibility = 'public'`) are readable by any signed-in user. Character secrets live in `character_profiles`, which stays owner-only. | By design, for future community features. Revisit before launching sharing. |
| 8 | Info | No Content-Security-Policy on app pages (Next inline scripts need nonces). Other headers are set (`nosniff`, `DENY` framing, referrer and permissions policies). | Open: add a nonce-based CSP in the proxy before launch. |

## Before going live

- Set `DEMO_MODE=false` (or leave it unset with Supabase configured), and set `DEMO_SESSION_SECRET` anyway.
- Keep `SUPABASE_SERVICE_ROLE_KEY` unset unless a feature needs it: the app never uses it today.
- Run `/api/health?deep=1` and `scripts/smoke.sh` after applying migrations.
