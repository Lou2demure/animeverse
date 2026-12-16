# Development handoff

Read this first when you pick up the project, then [ARCHITECTURE.md](ARCHITECTURE.md).

## Product rules from Louis (do not compromise on these)

These came directly from the product owner. Every phase must keep them.

1. **No AI image generation, anywhere.** All character art, expressions, poses, outfits, backgrounds and cinematic illustrations are uploaded by the user. The platform stores, organises and *selects* them. Do not add image-generation APIs, providers or keys.
2. **The AI picks visuals only from what exists.** The story engine returns structured visual instructions (background/location, characters present, positions, expressions, poses, outfits, optional illustration). Every reference is validated against the scenario's catalog (`src/lib/visuals/resolve.ts`). Unknown ids are dropped. Missing art falls back (closest match → neutral → main portrait → name plate; background → name match → default location → built-in sky). Never show a broken image.
3. **Memory must be real, not simulated.** Characters remember through rows in the database (`story_events`, `event_knowledge`, `character_memories`, `story_memories`) that are retrieved and fed back each turn. Do not rely on the model's context window as "memory".
4. **Decisions must actually matter.** Relationship values, story flags, character memories and pending consequences must change what happens later, not just the next paragraph. Persist them and read them back when planning future turns.
5. **Get one genuinely playable story working first.** Character uploads → scenario → AI conversation with choices and free text → saving and resuming. Build advanced systems on top of that slice, not before it.
6. **Reusable visual asset packs** are wanted: save a bundle (e.g. a character's expressions, some backgrounds, some illustrations) and reuse it across stories. Planned right after the playable slice (see Phase 6). Backgrounds and illustrations are already a reusable per-user library, and characters are already reusable across scenarios.

## Phase status

| Phase | Status |
|---|---|
| 1. Foundation | ✅ Done |
| 2. Character and scenario creation, user-uploaded visual assets | ✅ Done (2026-12-16) |
| 3. Playable vertical slice (start story, AI turns with visuals, choices + free text, save/resume, real memory and relationship writes) | ⏭ Next |
| 4. Narrative intelligence (consequences, flags, branching, chapters) | Not started (schema ready) |
| 5. Deep memory (retrieval ranking, summarisation, beliefs vs truth) | Not started (schema ready) |
| 6. Visual asset packs and stage polish (transitions, sprite animation) | Not started |
| 7. Polish and deployment | Not started |

The old Phase 6 ("visual generation") was removed at Louis's request.

### Phase 1: what works now

**Project and environment**

- Next.js 16, TypeScript, Tailwind 4 project.
- Zod-validated environment config.
- Demo mode with no credentials, and live mode with Supabase and Anthropic.

**Database**

- Schema for all phases (tables, enums, indexes, triggers). Phase 2 added the asset tables below.
- Row-level security with composite owner foreign keys.
- Private storage buckets with per-user folder policies.
- Profile auto-created on sign-up.
- Tested with `npm run test:db`.

**Auth**

- Supabase email/password sign-up and sign-in, plus the email-confirmation callback.
- Session refresh in `proxy.ts`.
- Demo sign-in with a signed cookie.
- Protected routes redirect to `/login?next=…`, and protected APIs return 401.
- Sign-out.

**Navigation and pages**

- App shell with a desktop side rail and a mobile bottom tab bar.
- Landing page and Home dashboard (continue playing, quick create, recently played, scenarios, characters, explore).
- Characters, Scenarios, Stories and Explore library pages. These list real data and show empty states.
- Settings saves display name, theme (dark, light, system), reduce motion, text speed, auto-advance delay, dialogue text size and the relationship HUD toggle. Settings persist server-side and apply the theme immediately.
- Engine status panel and a "Test AI connection" button.
- Error boundaries, a 404 page and loading skeletons.

**Design system**

- Tokens for colour, fonts (Shippori Mincho display, Zen Kaku Gothic New body) and motion.
- Components: VN-window `Panel` with ornaments, `Button`/`ButtonLink`, `Badge`, form fields, `EmptyState`, `SectionHeader`.
- `SceneBackdrop`: procedural sky, moon, skyline and drifting petals, with four presets.
- `DialogueBox` with a nameplate.

**AI layer**

- Orchestrator with per-task config, rate limiting, schema validation plus a corrective retry, and request logging.
- Anthropic adapter (structured outputs, effort, prompt caching, refusal fallbacks).
- Mock provider with per-task responders.

**Storage**

- `FileStorage` for Supabase Storage or local disk, plus an auth-gated file route.

### Phase 2: what works now

**Character creator** (`/characters/new`, `/characters/[id]/edit`)

- Tabs: Basics, Personality, Background, Behaviour, Relationship, Artwork. Guided mode shows the essentials; "Show more detailed fields" or Advanced shows everything.
- Unsaved-changes guard, live card preview, field-level validation errors.
- Profile page, duplicate (copies images), delete (with confirmation; removes the character from scenario casts).
- Library with search and folder/tag filters.

**Character art** (Artwork tab, and Assets → Character art)

- Slots: main portrait, six standard expressions (neutral, happy, sad, angry, surprised, embarrassed), custom expressions, poses, alternative outfits, other/reference sheets. Every slot is optional; one image is enough.
- Each image has a name, category, expression/pose/outfit keys, tags and a description. Preview dialog with edit, make primary, **replace file**, **move to another character**, delete, and optional "Describe with AI" (image *understanding*, which only writes a suggestion the user can apply).
- Up to 60 images per character.

**Asset manager** (`/assets`)

- Tabs: Character art, Backgrounds, Illustrations, with counts and total storage used.
- Backgrounds: upload (multi-file, drag and drop), search, category filter, rename, category, time of day, tags, description, replace, delete, "Used at" list, and **assign to a scenario location**.
- Illustrations: same, plus which characters appear in it and where it is linked.
- Deleting a used background clears it from locations (they fall back); deleting an illustration removes its triggers. The confirmation says so.

**Uploads** (`POST /api/assets/upload`, `src/lib/services/assets.ts`)

- One endpoint for character images, backgrounds and illustrations (new or replace).
- Size limit (10 MB), magic-byte type check (PNG, JPEG, WebP, GIF), 40-megapixel decompression-bomb guard, per-character and per-library caps.
- The browser downsizes big images first (to stay under Vercel's ~4.5 MB body limit).
- A WebP thumbnail (480 px, alpha kept for transparent sprites) is made with `sharp` for every upload. Width, height, byte size and transparency are stored.
- Files and DB rows stay consistent: a failed DB write removes the new files; replace swaps the row first, then deletes the old files.
- Files are served by `/api/files/...` with an owner check and `Cache-Control: private, max-age=31536000, immutable` (every upload gets a new random key).

**Scenario builder** (`/scenarios/new`, `/scenarios/[id]/edit`)

- Steps: Premise, World, Protagonist, Cast, **Visuals**, Opening (or Advanced: all on one page). Drafts autosave.
- Protagonist: "play as myself" or a fictional character.
- Cast with roles, relationship to the protagonist and NPC-to-NPC relationships; world facts.
- **Visuals step:** locations (name, description, background, default), cinematic illustration triggers (story event, scene, chapter milestone, character interaction, decision, custom; condition text, chapter, location, characters involved, play once), and a **live stage preview** that runs the same resolver the story engine will use and shows which image was picked and why.
- Scenario page shows locations (with thumbnails), the default location's background as the hero, cast, facts. Duplicate and delete work.

**Visual selection engine** (`src/lib/visuals/`)

- `buildVisualCatalog()` lists what a scenario can show, with short refs (L1, C1, I1) for the AI.
- `describeCatalogForPrompt()` renders that catalog as prompt text (deterministic, cache-friendly).
- `visualInstructionSchema` is the zod schema the story model must return.
- `resolveStage()` validates and resolves instructions with the fallbacks above. It never throws.
- `<VisualStage>` renders a resolved stage (background, up to four sprites in five positions, illustration overlay) without broken images.

### Tests (all passing at handoff)

- `npm run typecheck`, `npm run lint`: clean.
- `npm test`: 46 Vitest unit tests, including 14 for the visual resolver (exact/closest/neutral/portrait fallbacks, invented ids dropped, layouts, play-once illustrations, malformed input).
- `npm run test:db`: three suites on a real local Postgres 16 with a Supabase shim:
  - `rls_test.sql`: cross-user isolation for every table and storage policies;
  - `authoring_test.sql`: save/duplicate functions for characters and scenarios;
  - `visuals_test.sql`: locations, backgrounds, illustration triggers, stable location ids, duplicate remapping, delete behaviour, and that user B cannot attach user A's backgrounds, illustrations or locations.
- `npm run test:e2e`: 11 Playwright tests (desktop; foundation also on mobile), including the full asset flow (upload art into slots, custom expression, backgrounds, illustrations, attach to a scenario, stage preview fallbacks, reload persistence, usage list, replace, delete with fallback, no broken images) and upload security (wrong type rejected, other users get 404 on your files, forged uploads rejected).

### Known gaps and risks

- **The Supabase path has not been run against a live Supabase project.** Migrations and functions are tested on plain Postgres with a shim, and the repository code is typed, but the first live run may surface PostgREST embed or storage details. Test it as soon as credentials exist.
- `getCastOptions` loads every character to read default relationships (N queries). Fine for small libraries; replace with one query later.
- Character images moved to another character keep their original storage path (still inside the owner's folder, so access rules hold).
- The demo store is single-instance JSON; not for production.

## Phase 3 plan (next): one genuinely playable story

Goal: from a ready scenario, press **Start story** and play: the AI narrates and voices characters, the stage shows the user's art, the player picks choices or types freely, and everything is saved and resumable. Keep it small but real.

1. **Start a session.** `story_sessions` row with frozen scenario/protagonist/cast snapshots, initial `character_states` and `relationship_states` (from cast relationship types), first chapter and scene at the default location. Demo repository equivalents.
2. **Turn pipeline** (server action or route, one turn at a time):
   - Load context: scenario snapshot, last N `dialogue_messages`, running summary, top memories for present characters (SQL ranking by importance and recency), relationship values, flags, open consequences, and the visual catalog prompt.
   - `narrate_turn` (structured): narration and character lines (speaker, text, expression), `visual` (instruction schema above), 2 to 4 choices, and a proposed state delta (relationship changes with reasons, new memories with epistemic status, flags set, consequences scheduled, location change).
   - Validate the delta (clamp relationship changes, only present characters, only known flags/locations), resolve visuals, then persist everything in one transaction (RPC in Postgres; one mutate in demo mode).
   - Mock responder for demo mode that still produces deltas, so the memory and relationship plumbing is exercised without an API key.
3. **Play screen** `/play/[sessionId]`: `VisualStage` + `DialogueBox` with typewriter (uses the text-speed setting), click/space to advance, choice buttons, free-text input, backlog, auto-advance, skip, and illustration moments.
4. **Real memory and consequences from day one:** write `story_events` and `character_memories` every turn, retrieve them in step 2, and show in a debug panel (behind a toggle) which memories and flags were used, to prove they affect output.
5. **Save and resume:** autosave after each turn (`save_checkpoints`), Stories page lists sessions with Continue.
6. Tests: unit (delta validation, memory ranking), DB (turn RPC isolation), e2e (start → 3 turns with a choice and free text → reload → resume with memory intact).

## Later phases: decisions already made

- **Choices must not leak hidden values.** Never put relationship numbers or consequences in the choice wording.
- **Asset packs (Phase 6):** `asset_packs` + `asset_pack_items` (character, background or illustration references, owner-scoped with composite FKs). "Add pack to scenario" adds its characters to the cast and its backgrounds as locations. Export/import between users only after community features exist.
- **Stage polish:** cross-fades between backgrounds, sprite enter/exit, a per-character default outfit that persists across scenes (store the current outfit in `character_states`).
- **Rate limiting at scale:** use `recent_ai_request_count()` or a shared store.

## Gotchas

- Next 16: use `proxy.ts`, not `middleware.ts`. `params`, `searchParams` and `cookies()` are async. Run `npx next typegen` before `tsc` (the `typecheck` script does this). Read `node_modules/next/dist/docs/` for API details.
- `cacheComponents` is deliberately off (see `next.config.ts`).
- `@types/node` is pinned to v22 for Vitest 5 peer compatibility.
- Playwright's browser download host may be blocked in some sandboxes. Use `PW_CHANNEL=chrome` with a system Chrome.
- The demo store is single-instance and not for production. On Vercel it writes to `/tmp`.
- `sharp` must stay a direct dependency (thumbnails). It is in Next's server-external list, so it is not bundled.
- Thumbnails and originals are separate files: anything that deletes or copies an image must handle both (`removeStoredImage`, `copyCharacterImages`).
