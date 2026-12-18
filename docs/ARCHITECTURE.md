# Architecture

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript strict | `proxy.ts` replaces the old `middleware.ts` in Next 16. |
| Styling | Tailwind CSS 4 with CSS-variable design tokens | Tokens live in `src/app/globals.css`. |
| Auth / DB / files | Supabase (Auth, Postgres with RLS, Storage) | Optional: demo mode replaces all three. |
| Story AI | Provider abstraction. The Anthropic adapter defaults to `claude-opus-5-5`. | The mock provider is used when no key is set. |
| Artwork | **User uploads only** (no image generation) | Stored in Supabase Storage; `sharp` makes WebP thumbnails; `src/lib/visuals` selects art for each scene. |
| Validation | zod 4 | Used for env, forms, settings and every AI output. |
| Tests | Vitest (unit), Playwright (e2e), psql script (RLS) | |

`cacheComponents` is **off**. Almost every page is per-user, so pages render dynamically. Revisit this for public pages in Phase 7.

## Source layout

```
src/
  proxy.ts                    auth gate + Supabase session refresh
  app/
    page.tsx                  landing
    (auth)/login, signup      sign-in (Supabase) or demo entry
    auth/callback             Supabase email-confirm / OAuth redirect
    (app)/                    signed-in area, wrapped in AppShell
      home, characters, scenarios, stories, explore, settings
    api/health                public config summary (no secrets)
    api/ai/ping               AI pipeline check (auth + rate limit + validation + log)
    api/files/[bucket]/[...key]  auth-gated private file serving (immutable caching)
    api/assets/upload         one upload endpoint for character art, backgrounds, illustrations
    (app)/assets              asset manager
    play/[id]                 game screen (full screen, outside the app shell)
  components/
    ui/        Button, Panel (VN window), Badge, Field/Input/Select/Toggle, EmptyState
    scene/     SceneBackdrop (procedural sky/skyline/petals), DialogueBox
    layout/    AppShell, SideNav, BottomNav, Logo, PageHeader
    library/   Character/Scenario/Story cards
    assets/    CharacterArt (slots + details dialog), LibraryManager (backgrounds, illustrations)
    scene/     VisualStage (resolved stage renderer)
    play/      PlayScreen (stage, typewriter, choices, free text), Backlog and Story notes, Start/Delete buttons
    scenarios/ builder steps incl. scenario-visuals (locations, illustration triggers, stage preview)
  lib/
    config/env.ts             zod-validated env; demo-mode and provider resolution
    auth/                     demo-session cookie (HMAC), getSession/requireSession, server actions
    data/                     DataRepository interface + Supabase and Demo implementations
    ai/                       orchestrator, per-task model config, providers (anthropic, mock), rate limiter
    storage/                  FileStorage (Supabase Storage or local disk in demo mode)
    services/assets.ts        upload pipeline: validate, thumbnail, store, DB row, rollback, replace
    visuals/                  catalog (what a scenario may show), resolver (AI instructions → assets + fallbacks)
    story/                    play engine: types, memory ranking (memory.ts) behind a retriever interface
                              (retrieval.ts), memory consolidation (consolidate.ts), narrate_turn task + demo
                              storyteller, turn validation (delta.ts), engine (start/playTurn), recap.ts,
                              actions, client-safe view
supabase/
  migrations/                 schema + RLS + storage buckets/policies
  tests/                      Supabase shim for plain Postgres + RLS test script
```

## Runtime modes

`isDemoMode()` is true when Supabase is not configured, or when `DEMO_MODE=true` is set.

| Concern | Live | Demo |
|---|---|---|
| Auth | Supabase email/password (`@supabase/ssr` cookies) | Signed `av_demo_session` cookie with a random user id |
| Data | `SupabaseRepository`, which queries with the user's JWT so RLS applies | `DemoRepository`, one JSON file per user, with serialised writes |
| Files | Supabase Storage private buckets | Local disk under the demo data dir |
| AI | `AI_PROVIDER` / `ANTHROPIC_API_KEY` | `MockProvider` (per-task canned responders) |

Pages never branch on the mode. They call `requireSession()` and get back `{ user, repo }`.

## AI orchestration

The rules:

- Every model call goes through `AIOrchestrator.run()` (`src/lib/ai/orchestrator.ts`).
- Each call names a **task** (narrate_turn, generate_choices, extract_memories, and so on). Each task has its own model, effort and max tokens (`model-config.ts`). `AI_MODEL_<TASK>` overrides the model for one task.
- The orchestrator rate-limits per user, then calls the provider.
- It **validates the output against the task's zod schema**. On a mismatch it sends one corrective retry, telling the model what was wrong. Then it logs to `ai_requests` (or to memory in demo mode).
- It returns typed data or an `AIError` (`invalid_output`, `refused`, `rate_limited`, `provider_error`, `not_configured`).
- The orchestrator **never writes story state**. Callers (the Phase 3 and 4 story engine) decide what validated data to persist. This keeps unvalidated model output from overwriting the database.

How the Anthropic adapter calls the model:

- It uses `client.beta.messages.parse` with structured outputs (`betaZodOutputFormat`) and per-task `effort`.
- The system prompt is cached (`cache_control`), and server-side refusal fallbacks are on (`fallbacks: "default"`).
- `refusal` and `max_tokens` stop reasons are handled explicitly. The SDK retries 429 and 5xx errors itself.

The mock provider has one responder per task. It fails loudly (`not_configured`) for tasks that have no responder yet. Every new task needs a mock responder so demo mode keeps working.

## Data model (summary)

All user content has `owner_id`, and RLS enforces `owner_id = auth.uid()`. Child rows use **composite foreign keys** `(parent_id, owner_id)`, so nobody can attach rows to another user's parent row.

- **Authoring:** `characters`, `character_profiles` (personality, background and behaviour as jsonb, plus `extracted_visual_traits`, kept separate from the user's own text), `character_images` (category, label, description, extracted description), `protagonists`, `scenarios`, `scenario_characters` (role, relationship to the protagonist, presence at start), `scenario_character_relationships`, `world_facts`.
- **Play:** `story_sessions` (with frozen scenario and protagonist snapshots, a running summary, and the branch parent), `chapters`, `scenes` (present characters, background asset), `dialogue_messages` (seq-ordered), `story_decisions`, `pending_consequences` (delayed effects), `story_flags`.
- **Characters in play:** `character_states` (presence, emotion, goals, private agenda), `relationship_states` (eight independent dimensions, directed; NULL means the protagonist), `relationship_events` (the *why* behind each change).
- **Truth vs belief:**
  - `story_events` holds what actually happened.
  - `event_knowledge` records who knows about each event, how they learned it, and the version they believe.
  - `character_memories` carries an `epistemic_status` (`witnessed`, `told`, `believes`, `suspects`, `misinformed`). Memories are superseded, not deleted.
- **Story memory:** `story_memories` (summaries, milestones, open plot threads).
- **Visual assets (all user-uploaded):**
  - `character_images`: category (main, expression, pose, outfit, reference_sheet, other), `expression`/`pose`/`outfit` keys (lowercase `a-z0-9_`), tags, file info (thumbnail, size, dimensions, transparency).
  - `backgrounds` and `illustrations`: per-user reusable libraries.
  - `scenario_locations`: each location can show one background (composite FK, set null on delete); one default per scenario.
  - `scenario_illustrations`: trigger type, condition, characters, chapter, location, play once.
  - `scenes.location_id` / `scenes.background_id` record what was shown.
- **Saves:** `save_checkpoints` (slot or autosave, with a state snapshot).
- **Ops:** `ai_requests` (usage, latency, status per call).

Storage buckets `character-images` and `scene-assets` (backgrounds, illustrations) are private. Object keys start with `<user_id>/`, and the storage policies check that prefix.

## Security notes

- Secrets are read only in server modules, and provider SDKs are imported only from `server-only` files. The browser receives `NEXT_PUBLIC_SUPABASE_*` only.
- The demo session cookie is HMAC-SHA256 signed, httpOnly and sameSite=lax, and expires after 30 days.
- Redirects after sign-in accept same-site relative paths only.
- File serving checks that the key belongs to the signed-in user, and serves with `nosniff` and a sandboxing CSP. SVG uploads are not accepted.
- Uploads are type-checked by magic bytes (not the declared MIME type), size-limited, and decoded with a pixel limit.
- The in-memory rate limiter is per instance. The durable option is `recent_ai_request_count()` over `ai_requests`; switch to it or a shared store in Phase 7.

## Visual selection

The story model never sees file paths or invents images. For each scenario, `buildVisualCatalog()` lists the locations, the user's backgrounds, the cast's character images and the linked illustrations, each with a short ref. `describeCatalogForPrompt()` gives the model that list. The model returns a `visualInstructionSchema` object; `resolveStage()` maps refs, ids or exact names back to real assets, drops anything unknown (with warnings for logging), and applies fallbacks. The scenario builder's stage preview runs the same code, so what the author sees is what play will show.

## Story turns

`playTurn` (server only) loads the saved state, ranks memories, asks `narrate_turn` for a structured turn, validates it into a `TurnDelta` (`validateTurn`: ids only, clamped numbers, real asset refs) and saves it in one transaction (`apply_story_turn` RPC with a row lock and an expected-turn check; demo: one mutate using the same `applyDeltaToState` logic). The model never writes to the database. The browser gets a `PlayView` without character sheets, secrets or consequence text.

The SQL turn function is a chain of wrappers, one per feature migration: `apply_story_turn` (0014: memory consolidation) → `apply_story_turn_endings` (0012: endings, refuses turns once ended) → `apply_story_turn_knowledge` (0007–0011: chapters, NPC pairs, who knows what, turn snapshot) → `apply_story_turn_core` (0005). `branch_story` is chained the same way (`branch_story` 0014 → `branch_story_endings` 0012 → `branch_story_core` 0010). To add a feature, rename the current top function and wrap it.

**Memory retrieval** goes through `MemoryRetriever` (`story/retrieval.ts`). The only retriever is `local` (importance + recency + presence + stemmed keyword overlap; free, no external service). A future semantic retriever plugs in there and must fall back to `local` on failure (`retrieveMemories` does this). Adding a paid service needs Louis's approval first.

**Memory consolidation**: when one character has at least 8 first-hand, everyday memories (importance ≤ 3, not promises, secrets or revelations) older than 12 turns, the engine merges up to 12 into one summary (`consolidate_memories` task; a plain digest if the AI call fails) and saves it with the turn. The originals stay in the database, inactive, with `superseded_turn`; branching from an earlier turn reactivates them.

**Endings**: the storyteller may return `state.ending` (happy, bittersweet, tragic, open + epilogue) from turn 8. The story is then completed: no more turns, no saves; branching from an earlier turn or loading a save reopens that path.

**Save slots** (`story_saves`) store a name and a turn; loading one branches from that turn, so it never overwrites anything.

**Recordings and Replay Mode**: after every turn the engine records a frame (the turn's lines, the resolved stage and the art each line showed) into a recording (`src/lib/replay`, migration 0022). Replay Mode (`/replay/[id]`) plays recordings in the same `VnScene` as the AI player, with no path to the AI. See [REPLAY.md](REPLAY.md).

**Audio** (`src/lib/audio`, `src/components/audio`, migration 0023): an owner-only audio library (`audio_assets` + private bucket `audio-assets`), per-location scene audio stored on `scenario_locations.audio`, and one client-side `AudioEngine` singleton that plays music, ambience and interface sounds. The player's volume settings live in `profiles.settings.audio`, never in a story. Replay frames carry the resolved scene audio. Character voice barks (`src/lib/voice`, migration 0024) reuse the same table, bucket, upload pipeline and engine: clips are `audio_assets` rows with category `voice`, a character and an emotion; a line's emotion comes from its existing expression. See [AUDIO.md](AUDIO.md).
