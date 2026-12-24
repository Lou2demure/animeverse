# Development handoff

Read this first when you pick up the project, then [ARCHITECTURE.md](ARCHITECTURE.md).

## Product rules from Louis (do not compromise on these)

These came directly from the product owner. Every phase must keep them.

1. **No AI image generation, anywhere.** All character art, expressions, poses, outfits, backgrounds and cinematic illustrations are uploaded by the user. The platform stores, organises and *selects* them. Do not add image-generation APIs, providers or keys.
2. **No AI storytelling.** Decided by Louis on 2026-12-23. Users write every line, choose every image and order every scene themselves. Nothing about creating, saving, previewing or playing a story may call an AI. Stories are linear: no choices or branches.
3. **Writing must be as simple as writing a document.** Three block types, visual selection of the user's own uploads, no technical terms, no node editor.
4. **Never lose the user's work or data.** Autosave, no silent overwrites, and stories made with the old AI storyteller stay readable. Never show a broken image.
5. **Preserve the visual novel presentation** (stage, sprites, dialogue box, themes).
6. **Reusable visual asset packs** are wanted: save a bundle (e.g. a character's expressions, some backgrounds, some illustrations) and reuse it across stories. Planned right after the playable slice (see Phase 6). Backgrounds and illustrations are already a reusable per-user library, and characters are already reusable across scenarios.

## Current state (2026-12-23)

The AI storyteller was replaced by a manual script editor. Read [STORY_EDITOR.md](STORY_EDITOR.md) for how stories work now. Everything below about AI turns, memory, relationships in play, choices, branching, save slots, endings and recording (phases 3 to 5, and parts of 6 and 7) is **history**: that code is gone, its database tables and data remain. The rest (authoring, assets, packs, audio, voices, display settings, auth) still applies.

The only AI left is the optional "Describe with AI" button on character art. On 2026-12-24 the AI usage, credits, key and engine-status sections of Settings and the `/admin/ai` dashboard were removed too; see [AI_COSTS.md](AI_COSTS.md).

## Phase status (history)

| Phase | Status |
|---|---|
| 1. Foundation | ✅ Done |
| 2. Character and scenario creation, user-uploaded visual assets | ✅ Done (2026-12-16) |
| 3. Playable vertical slice (start story, AI turns with visuals, choices + free text, save/resume, real memory and relationship writes) | ✅ Done (2026-12-16, branch `phase-3`) |
| 4. Narrative intelligence (chapters, branching saves, richer consequences, multi-character scenes) | ✅ Chapters, branching (any turn), relationships between characters (`phase-4`, `phase-5`); endings, save slots, recap (`phase-6`). Deeper multi-character direction still open |
| 5. Deep memory (embeddings retrieval, memory consolidation, beliefs vs truth, character knowledge) | ✅ Who knows what (`phase-5`); consolidation and a swappable retriever with a local stemmed ranker (`phase-6`). Embedding retrieval waits for Louis's OK on a provider |
| 6. Visual asset packs and stage polish (transitions, sprite animation) | ✅ Asset packs (`phase-4`), stage polish (`phase-5`) |
| 7. Polish and deployment | ✅ On `phase-7`: error pages, daily AI quota + usage page, security review (docs/SECURITY.md), phone layout checks. First live deploy waits for credentials |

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

### Phase 3: what works now

The first genuinely playable story. Demo mode plays end to end with the built-in demo storyteller; with `ANTHROPIC_API_KEY` set, the same pipeline calls Claude.

- **Start a story** from a ready scenario (scenario page, "Start story"). The scenario, protagonist and cast are frozen into a snapshot, characters get their starting relationship (from the cast's relationship type) and presence, and chapter 1 / scene 1 starts at the default location. The opening turn is generated straight away; if it fails, the play screen shows "Begin the story" to retry.
- **One turn** (`src/lib/story/engine.ts`, `playTurn`):
  1. Load the full state from the database (`repo.getStory`): messages, relationships, flags, pending consequences, memories, events.
  2. Rank memories (`memory.ts`): importance, recency, who is present and keyword overlap with what the player just did; critical memories (importance ≥ 9) always go in.
  3. Build the turn context (`narrate.ts`): stable parts first (story, protagonist, cast sheets with secrets, visual catalog) for caching, then the volatile state (relationships as words and numbers, memories, events, flags, due consequences as Q1/Q2 refs, recent dialogue, the player action).
  4. `narrate_turn` returns structured output: beats, visuals, 2–4 choices and a proposed state change.
  5. `validateTurn` (`delta.ts`) trusts nothing: refs/ids/names map to real cast members, lines written for the protagonist are dropped, unknown speakers become narration, relationship steps clamp to ±15 per dimension per turn, memories are capped (6) and clamped (importance 1–10), flags must match a key pattern, consequences are capped (3) and only due ones can fire, visuals go through `resolveStage`.
  6. Save atomically: `apply_story_turn` RPC in Postgres (row lock + expected-turn check, so a second tab can't overwrite), or one mutate in the demo store. A stale turn raises `StoryConflictError` and the UI offers Reload.
- **Decisions matter:** every choice or free-text line is stored as a decision (and a story-level memory); relationship changes are stored with their reason (`relationship_events`); characters store their own memories with an epistemic status; flags persist; scheduled consequences fire on a later turn. The demo storyteller really reads this state: e.g. ignore a character, and on a later turn they say "I haven't forgotten…", and two turns later "Something from earlier catches up with you". This is covered by unit and browser tests.
- **Play screen** `/play/[id]` (outside the app shell, full screen): `VisualStage` with the user's uploaded art (speaker's expression per line, other characters dimmed), dialogue box with typewriter (text speed and reduce motion settings; click, Space or Enter to advance), choices, free text (500 characters), "Stay quiet and let the scene continue", backlog, and **Story notes**: relationships (values only when "Show relationship overview" is on in Settings, otherwise a word such as Warm or Wary), every memory with the ones recalled last turn highlighted, key events, flags, a count of consequences still to come (without the text), and the story-so-far summary. Secrets, character sheets and consequence text never reach the browser (`toPlayView`).
- **Save and resume:** saved after every turn; reload or another device resumes exactly. Stories page lists playthroughs (click to continue, Delete with confirmation); Home shows Continue for the latest active story.
- A running summary is refreshed every 6 turns.

Also: **Auto** (advances after the "auto-advance delay" setting) and **Skip** (jump to the choices).

Not in Phase 3 (deliberately): save slots / branching, chapters beyond 1, NPC↔NPC relationship changes, story completion.

### Asset packs (Louis's rule 6): what works now

- **Assets → Packs** tab: create a pack (name, description) and pick any of your characters (with all their art), backgrounds and illustrations. Edit or delete it at any time. Packs only reference assets; deleting an asset removes it from every pack, and deleting a pack deletes no art.
- **Add to scenario** (from a pack card): characters join the cast with their default relationship, each background becomes a location showing it (the first becomes the default if the scenario had none), each illustration gets a "story event" trigger whose condition is the illustration's description. Anything already in the scenario is skipped, so adding twice is safe; limits (12 cast, 30 locations, 40 illustrations) are reported as skipped. A link goes straight to the scenario's Visuals step to fine-tune.
- Data: `asset_packs` + `asset_pack_items` (one of `character_id` / `background_id` / `illustration_id` per row, composite FKs to the owner's assets, cascade on delete); `save_asset_pack(p_id, p)` replaces a pack atomically. Demo store v5 adds `packs`. Code: `src/lib/services/packs.ts`, `src/components/assets/pack-manager.tsx`.
- Not yet: sharing packs between users (needs community features), "save this scenario as a pack".

### Phase 4 so far: chapters

- `narrate_turn` may return `state.chapterEnd` (title, summary) at a natural turning point; the context tells the model which chapter it is in, how many turns in, and the summaries of earlier chapters.
- Validation ignores a chapter end before the chapter has run `MIN_CHAPTER_TURNS` (4) turns.
- Saving closes the chapter (title, summary, completed), opens the next one from the following turn with a fresh scene, and stores a milestone memory (importance 8) so the summary keeps feeding later turns. SQL: migration `20261216000007_story_chapters.sql` wraps `apply_story_turn` (the original is now `apply_story_turn_core`) and adds `chapters.started_turn`.
- Play screen: "Chapter N · Turn T" in the header, a "Chapter N complete" card after the closing turn, chapter summaries in Story notes; the Stories list shows the current chapter.
- The demo storyteller closes a chapter after 5 turns in it.

### Phase 4 so far: branching

- **Branch** on the play screen (with a confirmation) copies the story exactly as it is now, including dialogue, chapters, scenes, decisions, consequences, flags, character and relationship state with reasons, events and witnesses, and all memories, into a new story titled "… (branch, turn N)", then opens it. The copy links back with "Open the original"; both continue independently. This also works as a manual save before a big decision.
- SQL: `branch_story(p_session, p_title)` (migration `20261216000008_story_branches.sql`) remaps chapter, scene, relationship and event ids; demo: `structuredClone` with fresh ids.

### Phase 4 so far: relationships between characters

- `narrate_turn` can return `npcRelationshipChanges` (from → to, dimension, amount, reason). The context lists each directed pair with the scenario's label and current values.
- Validated like the protagonist's (both must be cast members, not the same one, ±15 per turn), stored as `relationship_states` rows with both subject and target set (created on first change with the scenario's label), each change in `relationship_events` with its reason. SQL: migration `20261216000009_npc_relationships.sql` (replaces the `apply_story_turn` wrapper; chapters unchanged).
- Story notes shows "Between characters" (a word, or values when the overview setting is on). Branches copy these too.
- The demo storyteller shows everyone present on stage (up to three) and has another present character react (jealousy or sympathy) to how you treat the lead.

### Phase 5 so far: branch from an earlier turn (branch `phase-5`)

- After every turn the in-place state (session fields, character and relationship state including pairs, flags, consequence statuses, chapters) is saved: `story_turn_states` + `capture_turn_state()` in SQL (migration `20261216000010_branch_from_turn.sql`), `turnSnapshots` in the demo store (never sent to the browser).
- `branch_story(p_session, p_title, p_turn)`: with a turn, the copy is the story as it was right after it. Accumulating rows are filtered by turn, or by that turn's transaction time where a table has no turn column. Chapters closed later reopen, consequences fired later are pending again, and later relationship pairs and reasons are left out.
- UI: the Backlog groups lines by turn, with "Branch from here" at the end of each earlier turn.
- Stories started before this migration have no snapshots for their old turns, so they can only be branched from the current point (the error says so).

### Phase 5 so far: who knows what, and recall by name

- Events now record **who knows them and how**: witnessed, told, heard a rumour, or worked it out, with the version they believe when it differs from the truth. The storyteller sees each recent event as E1…E8, with "Known by" and "Not known to", and is told characters act only on what they know. It can return `state.knowledge` updates; validation maps refs, drops unknown events or characters, and never downgrades a witness. SQL: migration `20261216000011_event_knowledge.sql` (wrapper upserts `event_knowledge`). Demo events carry `knowledge` with the turn it was learned, so branching from an earlier turn forgets later rumours (SQL filters by time).
- **Recall by name:** if the player mentions a cast member (any part of the name, whole word), that character's memories are ranked as if they were present (`mentionedIn` in `memory.ts`).
- Story notes shows, for each key event, who knows it and how (not the false versions themselves).
- The demo storyteller spreads a slanted rumour of the latest event to another cast member when a consequence fires.
- Still open for deeper memory: embedding-based retrieval (pgvector), consolidating old minor memories into summaries, and NPCs proactively passing on information between scenes.

### Phase 5 so far: stage polish

- Backgrounds cross-fade (the old scenery stays underneath while the new one fades in), characters fade and rise in when they enter and fade out where they stood when they leave, and moving to another location shows a short title card with its name.
- Everything respects the "Reduce motion" setting (`motion` prop on `VisualStage`) and the system's reduced-motion preference (`[data-motion]` in `globals.css`).
- Not yet: sprite idle animation, per-character outfit persistence across scenes, screen shake or flash effects.

### Phase 6: endings, save slots, recap, memory consolidation (branch `phase-6`)

- **Endings.** From turn 8 the storyteller may end the story with `state.ending` (happy, bittersweet, tragic or open, with a title and an epilogue). The story is marked completed, takes no more turns or saves, and the play screen shows an ending card ("Choose differently" opens the Backlog to branch; "Load a save"; "Endings you've found"). The scenario page lists the endings found across playthroughs ("1 of 4 kinds of ending"), and story cards show an ending badge. SQL: migration `0012` (`story_sessions.ending`; the turn wrapper refuses turns on an ended story; branching from an earlier turn reopens it). The demo storyteller ends the story when you say goodbye, farewell or "the end" at turn 8 or later.
- **Save slots.** "Saves" in the play header: name the current point; "Load" opens a copy of the story from that turn (a branch), so loading never overwrites anything. Up to 30 per story. SQL: migration `0013` (`story_saves`, `save_story_point`, which takes the turn and preview from the database).
- **Recap.** "Previously…" opens when you come back to a story you last played more than 30 minutes ago (once per browser session), and from Story notes. Built from saved state only (closed chapters, running summary, top events, where you stand with each character, the last exchange); no AI call.
- **Memory consolidation.** See ARCHITECTURE.md ("Memory consolidation"). SQL: migration `0014`. The demo storyteller writes a "[Demo] … remembers N small moments" summary.
- **Retrieval interface.** `MemoryRetriever` with the `local` retriever (now with light stemming, so "promised" finds "promise"). `MEMORY_RETRIEVER=local` is the only option; no paid service was added.
- `/api/health?deep=1` probes the new migrations (it can now probe a column, not only a table).

### Phase 7: multi-character scenes, autonomy, hardening (branch `phase-7`)

- **Characters come and go on purpose.** The storyteller returns `entering`/`leaving` with a reason; validation turns real presence changes into short system lines ("Ren arrives: looking for Hikari"), arrivals first and departures last. Someone who speaks and then leaves ends the turn off stage. The Backlog shows these lines.
- **Character autonomy.** Each character has a current goal and, when off stage, whereabouts (`agendas`; SQL migration `0015`, `character_states.current_goals[0]` and `whereabouts`). The context lists them under AGENDAS and ELSEWHERE, and the prompt tells characters to pursue their goals, talk to each other, and arrive on their own when it makes sense (at most one unprompted move per turn). The demo storyteller has an off-stage lead arrive "looking for you", and a bystander walk out when you're cold to someone.
- **Errors.** Error pages use Next 16's `retry()`; the play page has its own error page and loading skeleton; `global-error.tsx` covers root layout failures; a stage error boundary keeps the dialogue usable if drawing the stage fails.
- **Limits and usage.** Daily AI quota (`AI_DAILY_LIMIT_PER_USER`), counted durably from `ai_requests` (migration `0016`; rate-limited attempts don't count). Settings shows calls and tokens this month by task. Uploads are limited to 60 per minute per user. Provider error text is never shown to users.
- **Security review**: see [SECURITY.md](SECURITY.md). Fixed the demo-cookie default secret in production and the AI error leak; `rls_test.sql` now fails on any table without RLS, any policy open to anonymous users, or a definer function without a fixed search path.
- **Performance**: a story turn now loads art only for the story's cast, not the whole library.
- **Phones**: new `responsive.spec.ts` (Pixel 7) checks that every main page and the play screen fit without sideways scrolling and that a story plays by tapping. It caught the play header squeezing the title to one letter; the toolbar now wraps under the title.

### Saved playthroughs and Replay Mode

Every AI playthrough is recorded scene by scene and can be replayed with no AI calls. A finished story (or one saved with "To script" while playing) appears under Stories → Completed Playthroughs. Replay Mode (`/replay/[id]`) is a separate route that only reads the recording; a unit test fails if its imports ever reach the AI. Migration `0022`. Details: [REPLAY.md](REPLAY.md).

### Audio (music, environmental sounds, interface sounds)

Assets → Audio holds the user's own music and sound effects (MP3, WAV, OGG, M4A; three categories). Each scenario location can play a music track (or keep the previous scene's music, or go silent) plus up to six environmental sounds; the player and replays fade between them as the story moves. Settings → Sound and music (and the player's Audio menu) hold the player's own volumes, mute, per-channel switches and interface sound choices. Migration `0023`. Details: [AUDIO.md](AUDIO.md).

### Character voice barks

Character editor → Voice: each character's own short voice clips, filed under 15 emotions (Normal, Happy, Sad, Angry, Embarrassed, Surprised, Confused, Excited, Laughing, Crying, Questioning, Greeting, Disappointed, Shy, Special reactions). While a story or replay plays, a character's spoken line can play a clip picked from the line's emotion (its expression), at random without repeating, falling back to a related category and then Normal. Sound settings add Character voices (volume, on/off, how often: Rarely, Occasionally (default), Frequently, Every line). Under the scene, "Voice for this line" lets the creator pick a clip for that line or go back to Automatic. Migration `0024`. Details: [AUDIO.md](AUDIO.md#character-voices).

### Deployment prep

- `docs/DEPLOYMENT.md`: Supabase setup with migration order, auth URLs, Anthropic and Vercel settings, an env var table, and a smoke test checklist.
- `/api/health?deep=1` reports whether the live database has every migration (it probes one table per milestone migration) and returns 503 with `missingMigrations` if not.
- `scripts/smoke.sh <url>`: checks the schema, the live engines (not demo), the landing and login pages, and the auth gate.
- `maxDuration = 300` on the pages whose server actions call the AI (play, scenario, character edit, assets).

### Tests (all passing at handoff)

- `npm run typecheck`, `npm run lint`: clean.
- `npm test`: 85 Vitest unit tests (character movements and goals, daily quota, friendly AI errors and the production demo secret added in Phase 7) (packs, chapters, branching from any turn, character-to-character relationships, who-knows-what, recall by name, endings, save slots, recap, memory consolidation and stemmed retrieval included), including 14 for the visual resolver and 13 for the story engine (memory ranking, turn validation and clamping, state application, no secrets in the play view, and a full demo playthrough: opening → cold choice → free text that triggers a recalled memory → consequence firing → stale-turn rejection).
- `npm run test:db`: six suites (`ai_usage_test.sql` added; `rls_test.sql` checks RLS coverage) (`story_test.sql` also covers chapters, branching, endings, save slots and memory consolidation) on a real local Postgres 16 with a Supabase shim:
  - `rls_test.sql`: cross-user isolation for every table and storage policies;
  - `authoring_test.sql`: save/duplicate functions for characters and scenarios;
  - `story_test.sql`: `start_story` and `apply_story_turn` (scene change on new location, clamped relationship steps with reasons, memory importance clamp, decision memory and keywords, flag upsert, witnesses, consequences scheduled and fired, stale turn rejected, another user can't read or write the story);
  - `visuals_test.sql`: locations, backgrounds, illustration triggers, stable location ids, duplicate remapping, delete behaviour, and that user B cannot attach user A's backgrounds, illustrations or locations.
- `npm run test:e2e`: 15 Playwright tests (`responsive.spec.ts` added for phones), including the play loop (upload art → ready scenario → Start story → choice → free text → the character remembers → story notes → reload resumes → skip/auto → consequence fires → chapter closes → recap → save slot → branch, play the branch, back to the original → branch from turn 2 → play on to an ending → endings on the scenario page and story cards → load the save → delete all) and asset packs (build, add to a scenario, add again is a no-op, edit, delete), and a draft scenario explaining why it can't start. Earlier tests: (desktop; foundation also on mobile), including the full asset flow (upload art into slots, custom expression, backgrounds, illustrations, attach to a scenario, stage preview fallbacks, reload persistence, usage list, replace, delete with fallback, no broken images) and upload security (wrong type rejected, other users get 404 on your files, forged uploads rejected).

### Known gaps and risks

- **The Supabase path has not been run against a live Supabase project.** Migrations and functions are tested on plain Postgres with a shim, and the repository code is typed, but the first live run may surface PostgREST embed or storage details. Test it as soon as credentials exist.
- `getCastOptions` loads every character to read default relationships (N queries). Fine for small libraries; replace with one query later.
- Character images moved to another character keep their original storage path (still inside the owner's folder, so access rules hold).
- The demo store is single-instance JSON; not for production.
- The Supabase story path (`start_story`, `apply_story_turn`, `getStory`) is tested in Postgres but not yet against live Supabase/PostgREST.
- The real Claude storyteller has not been played with an API key in this environment; the prompt and schema are tested through the demo storyteller only. Expect to tune `NARRATE_SYSTEM` after the first real sessions.
- `getStory` loads up to 300 active character memories and 80 messages per turn. Consolidation keeps the active set small, but very long stories may still need SQL-side ranking.
- Endings, saves and consolidation are tested on Postgres and in demo mode, not yet on live Supabase.
- The ending rule ("from turn 8, when the story has reached a natural close") is prompt-only for the real storyteller; tune it after real sessions.

## Phase 4 plan (next): narrative intelligence

1. **Multi-character scenes:** let the storyteller bring characters in and out deliberately (presence is already stored); lead-character rotation is only in the demo storyteller.
2. ~~Chapters~~: done (see "Phase 4 so far").
3. ~~Branching~~: done, from the current point or any earlier turn.
4. ~~NPC↔NPC relationships~~: done.
5. **Live Supabase verification** of `start_story` / `apply_story_turn` and `getStory` (embedded `event_knowledge`).
6. Later (Phase 5): embedding-based memory retrieval, consolidation of old memories, NPCs acting on what they *believe* (`event_knowledge`).

## Later phases: decisions already made

- **Choices must not leak hidden values.** Never put relationship numbers or consequences in the choice wording.
- **Asset packs:** built (see above). Export/import between users only after community features exist.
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
