# Architecture

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript strict | `proxy.ts` replaces the old `middleware.ts` in Next 16. |
| Styling | Tailwind CSS 4 with CSS-variable design tokens | Tokens live in `src/app/globals.css`. |
| Auth / DB / files | Supabase (Auth, Postgres with RLS, Storage) | Optional: demo mode replaces all three. |
| AI (optional) | Only for describing uploaded character images. Provider abstraction; the Anthropic adapter defaults to `claude-opus-5-5`. | The mock provider is used when no key is set. |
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
    api/files/[bucket]/[...key]  auth-gated private file serving (immutable caching)
    api/assets/upload         one upload endpoint for character art, backgrounds, illustrations
    (app)/assets              asset manager
    (app)/stories/[id]/edit   script editor
    play/[id]                 story player (full screen, outside the app shell)
    replay/[id]               saved recordings of old AI stories
  components/
    ui/        Button, Panel (VN window), Badge, Field/Input/Select/Toggle, EmptyState
    scene/     SceneBackdrop (procedural sky/skyline/petals), DialogueBox
    layout/    AppShell, SideNav, BottomNav, Logo, PageHeader
    library/   Character/Scenario/Story cards
    assets/    CharacterArt (slots + details dialog), LibraryManager (backgrounds, illustrations)
    scene/     VisualStage (resolved stage renderer)
    scripts/   ScriptEditor, BlockCard, pickers, autosave, ScriptPlayer
    scenarios/ builder steps incl. scenario-visuals (locations, illustration triggers, stage preview)
  lib/
    config/env.ts             zod-validated env; demo-mode and provider resolution
    auth/                     demo-session cookie (HMAC), getSession/requireSession, server actions
    data/                     DataRepository interface + Supabase and Demo implementations
    ai/                       orchestrator, per-task model config, providers (anthropic, mock), rate limiter
    storage/                  FileStorage (Supabase Storage or local disk in demo mode)
    services/assets.ts        upload pipeline: validate, thumbnail, store, DB row, rollback, replace
    visuals/                  catalog (what a scenario may show), resolver (names/refs → assets + fallbacks)
    scripts/                  stories: format, compile (script → lines and stage), catalog, actions,
                              from-recording (old AI story → script)
    story/                    old AI stories, read-only (types, catalog, legacy, delete)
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
- AI has one use: describing an uploaded character image (`analyze_reference_image`), when the user presses "Describe with AI". Stories never use it; `tests/unit/no-ai.test.ts` checks the import graph.
- Each call names a **task**, with its own model, effort and max tokens (`model-config.ts`). `AI_MODEL_<TASK>` overrides the model for one task.
- The orchestrator rate-limits per user, then calls the provider.
- It **validates the output against the task's zod schema**. On a mismatch it sends one corrective retry, telling the model what was wrong. Then it logs to `ai_requests` (or to memory in demo mode).
- It returns typed data or an `AIError` (`invalid_output`, `refused`, `rate_limited`, `provider_error`, `not_configured`).
- The orchestrator never writes user data. Callers decide what validated output to use.

How the Anthropic adapter calls the model:

- It uses `client.beta.messages.parse` with structured outputs (`betaZodOutputFormat`) and per-task `effort`.
- The system prompt is cached (`cache_control`), and server-side refusal fallbacks are on (`fallbacks: "default"`).
- `refusal` and `max_tokens` stop reasons are handled explicitly. The SDK retries 429 and 5xx errors itself.

The mock provider has one responder per task. It fails loudly (`not_configured`) for tasks that have no responder yet. Every new task needs a mock responder so demo mode keeps working.

## Data model (summary)

All user content has `owner_id`, and RLS enforces `owner_id = auth.uid()`. Child rows use **composite foreign keys** `(parent_id, owner_id)`, so nobody can attach rows to another user's parent row.

- **Authoring:** `characters`, `character_profiles` (personality, background and behaviour as jsonb, plus `extracted_visual_traits`, kept separate from the user's own text), `character_images` (category, label, description, extracted description), `protagonists`, `scenarios`, `scenario_characters` (role, relationship to the protagonist, presence at start), `scenario_character_relationships`, `world_facts`.
- **Stories:** `story_scripts` (title, description, player name, scenes and blocks as checked jsonb, revision, reading position).
- **Old AI stories (read-only, down to Saves):** `story_sessions` (with frozen scenario and protagonist snapshots, a running summary, and the branch parent), `chapters`, `scenes` (present characters, background asset), `dialogue_messages` (seq-ordered), `story_decisions`, `pending_consequences` (delayed effects), `story_flags`.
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

## Stories

Scripts are written in the editor and stored whole in `story_scripts` (migration 0025). `compileScript` turns a script into lines with a resolved stage; the player, the live preview and the editor's stills share it. See [STORY_EDITOR.md](STORY_EDITOR.md).

`buildVisualCatalog()` (`src/lib/visuals`) lists what can be shown: locations, backgrounds, character images and illustrations, always the signed-in user's own. `resolveStage()` maps names or refs to those assets with fallbacks; the scenario editor's test scene and old AI stories use it.

**Old AI stories** stay in their tables (`story_sessions` and children, `story_recordings`) and are read-only. See [REPLAY.md](REPLAY.md).

**Audio** (`src/lib/audio`, `src/components/audio`, migration 0023): an owner-only audio library (`audio_assets` + private bucket `audio-assets`), per-location scene audio stored on `scenario_locations.audio`, and one client-side `AudioEngine` singleton that plays music, ambience and interface sounds. The player's volume settings live in `profiles.settings.audio`, never in a story. Scripts get it from the scenario's places; replay frames carry their own copy. Character voice barks (`src/lib/voice`, migration 0024) reuse the same table, bucket, upload pipeline and engine: clips are `audio_assets` rows with category `voice`, a character and an emotion; a line's emotion comes from its existing expression. See [AUDIO.md](AUDIO.md).
