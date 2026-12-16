# Development handoff

Read this first when you pick up the project, then [ARCHITECTURE.md](ARCHITECTURE.md).

## Phase status

| Phase | Status |
|---|---|
| 1. Foundation | ✅ Done (2026-12-16) |
| 2. Character and scenario creation | ⏭ Next |
| 3. Core gameplay | Not started |
| 4. Narrative intelligence | Not started (schema ready) |
| 5. Persistent memory | Not started (schema ready) |
| 6. Visual generation | Not started (provider interface + mock ready) |
| 7. Polish and deployment | Not started |

### Phase 1: what works now

**Project and environment**

- Next.js 16, TypeScript, Tailwind 4 project.
- Zod-validated environment config.
- Demo mode with no credentials, and live mode with Supabase and Anthropic.

**Database**

- Full schema for all phases: 24 tables, enums, indexes and triggers.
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

**Image layer**

- `ImageProvider` interface, registry and a deterministic mock SVG provider.

**Storage**

- `FileStorage` for Supabase Storage or local disk, plus an auth-gated file route.

### Labelled as "coming in Phase N" (not mockups pretending to work)

- Character creator and scenario builder (Phase 2).
- Starting or resuming a story (Phase 3).
- Save slots (Phase 5).

### Tests (all passing at handoff)

- `npm run check`: tsc, ESLint and 26 Vitest unit tests (demo cookie, orchestrator, rate limiter, demo repository, env modes, mock images, storage keys).
- `npm run test:db`: migrations plus RLS isolation tests on local Postgres 16:
  - cross-user reads, writes and deletes are blocked;
  - the composite foreign keys reject cross-user links;
  - public-scenario reads work;
  - storage folder policies hold;
  - deleting a user cascades to their content.
- `npm run test:e2e`: Playwright on desktop and mobile viewports. It covers landing, the protected-route redirect, demo sign-in, navigation to every area, saving settings and the theme, the AI ping through the mock provider, sign-out, 401s on APIs, and forged-cookie rejection.

## Phase 2 plan (next)

Goal: start the vertical slice (create a character, upload references, create a scenario).

1. **Extend `DataRepository`** with character CRUD (including `character_profiles`), image metadata CRUD, and scenario CRUD with duplicate and archive. Also add protagonist CRUD and scenario cast management. Implement it in both `SupabaseRepository` and `DemoRepository` (extend the `DemoDocument` shape; bump `version` and migrate on read).
2. **Zod schemas** for character personality, background and behaviour (the jsonb shapes) in `src/lib/data/schemas/`. Validate in server actions.
3. **Character creator** at `/characters/new` and `/characters/[id]`:
   - Use tabbed sections: Basics, Personality, Background, Behaviour, Relationship default, References.
   - Offer guided (fewer fields) and advanced modes.
4. **Reference image uploads.** Use a server action or route that stores files at `character-images/<uid>/<characterId>/<uuid>.<ext>` via `getFileStorage()`. It should:
   - validate MIME type and size (10 MB max), and cap images per character (e.g. 12);
   - let the user set category, label, description and primary image;
   - offer optional `analyze_reference_image` (an AI task; add a mock responder). It writes `extracted_description` / `extracted_visual_traits` only. **Never** overwrite the user's own appearance text. The user can edit the extracted text.
5. **Scenario builder** at `/scenarios/new` and `/scenarios/[id]`:
   - Use guided steps: premise, world, genres (multi-select plus custom), tone and pacing, cast and relationships, protagonist (self or fictional), opening situation.
   - Offer an advanced single-page mode, and autosave drafts.
6. **Library pages:** replace the Phase notices with real create, edit, duplicate and delete actions. Ask for confirmation before deleting.
7. Add tests: unit tests for schemas and repository methods, and e2e for create character → upload image → create scenario.

## Phases 3 to 6: key design decisions already made

- **Turn pipeline (Phase 3/4)**, roughly:
  - `interpret_player_input` (intent; never decides for the protagonist)
  - → retrieve memory (SQL: active memories for the present characters by importance, recency and keyword overlap, plus open plot threads and pending consequences)
  - → `narrate_turn`. This is one structured call that returns narration, character lines (speaker, expression, text), the scene change, a proposed state delta and 2 to 4 choices.
  - → validate the delta (clamp relationship changes, e.g. ±15 per turn, and only for present characters)
  - → persist in one transaction (an RPC function in Postgres).
  - Run memory extraction and summarisation asynchronously after the reply, and every N turns.
- **Choices must not leak hidden values.** Never put relationship numbers or consequences in the choice wording.
- **Images (Phase 6):**
  - Reuse assets by key (character + expression + outfit; location_key for backgrounds).
  - Generate cinematics only when `plan_visuals` flags a major moment.
  - Generate asynchronously: create a `visual_assets` row with status `pending`, and let the client poll or subscribe.
  - Fall back to `SceneBackdrop`.
- **Rate limiting at scale:** use `recent_ai_request_count()` or a shared store.

## Gotchas

- Next 16: use `proxy.ts`, not `middleware.ts`. `params`, `searchParams` and `cookies()` are async. Run `npx next typegen` before `tsc` (the `typecheck` script does this). Read `node_modules/next/dist/docs/` for API details.
- `cacheComponents` is deliberately off (see `next.config.ts`).
- `@types/node` is pinned to v22 for Vitest 5 peer compatibility.
- Playwright's browser download host may be blocked in some sandboxes. Use `PW_CHANNEL=chrome` with a system Chrome.
- The demo store is single-instance and not for production. On Vercel it writes to `/tmp`.
