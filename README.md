# Animeverse

An AI-powered anime visual novel platform. Players create characters, build scenarios, and play stories where the AI is the narrator, the director and every non-player character.

**Status:** Phase 1 (foundation) is complete. See [docs/HANDOFF.md](docs/HANDOFF.md) for what is built, what is next, and the decisions behind it. The architecture is described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start (demo mode, no credentials)

```bash
npm install
npm run dev
# open http://localhost:3000 and choose "Begin your story"
```

With no Supabase or Anthropic credentials, the app runs in **demo mode**:

- sign-in is a signed demo cookie,
- data is stored as JSON files in `./.demo-data`,
- AI replies come from a mock storyteller, and artwork from a mock image provider.

Demo content is labelled in the UI.

## Going live

1. Create a Supabase project. Apply the migrations in `supabase/migrations` in order, using `supabase db push` or the SQL editor.
2. In Supabase Auth, set the Site URL to your app URL. Add `<app-url>/auth/callback` as a redirect URL.
3. Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `ANTHROPIC_API_KEY`.
4. Run `npm run dev`. The Settings page shows which engines are live and includes a "Test AI connection" button.

### Deploy to Vercel

1. Import the GitHub repo into Vercel. The framework preset is Next.js, and no build settings are needed.
2. Add the environment variables from `.env.example` in the Vercel project settings. Always set `DEMO_SESSION_SECRET`.
3. Deploy, then add the production URL to Supabase Auth (Site URL and redirect URLs).

A demo-mode deployment works, but it stores data in `/tmp`, which does not survive restarts. Use it for previews only.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm run check` | Type check, lint and unit tests |
| `npm test` | Unit tests (Vitest) |
| `npm run test:db` | Applies the migrations to a throwaway local PostgreSQL 15+ and runs the RLS isolation tests |
| `npm run test:e2e` | Playwright end-to-end tests against a demo-mode production build (`PW_CHANNEL=chrome` uses a system Chrome) |

## Credentials needed for production

| Service | Used for | Env vars |
|---|---|---|
| Supabase | Auth, Postgres, Storage | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (plus `SUPABASE_SERVICE_ROLE_KEY` later for background jobs) |
| Anthropic | Story AI (narration, dialogue, choices, memory) | `ANTHROPIC_API_KEY`, optional `AI_MODEL` |
| Image provider (Phase 6) | Sprites, backgrounds, cinematic art | Depends on the provider chosen, e.g. a fal.ai, Replicate or OpenAI key |
| Vercel | Hosting | None in code; connect the repo |
