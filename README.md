# Animeverse

An AI-powered anime visual novel platform. Players create characters, upload their own artwork, build scenarios, and play stories where the AI is the narrator, the director and every non-player character. The platform never generates images: it organises the art you upload and picks the right expression, background or illustration for each moment.

**Status:** Phases 1 (foundation), 2 (character and scenario creation, user-uploaded visual assets) and 3 (the first playable story: AI turns with your art, choices and free text, saved memories, relationships and consequences, save and resume) are complete. On the stacked branches: asset packs, chapters, branching (from any turn), relationships between characters, who-knows-what memory, and stage transitions. See the handoff for what is next. See [docs/HANDOFF.md](docs/HANDOFF.md) for what is built, what is next, and the decisions behind it. The architecture is described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start (demo mode, no credentials)

```bash
npm install
npm run dev
# open http://localhost:3000 and choose "Begin your story"
```

With no Supabase or Anthropic credentials, the app runs in **demo mode**:

- sign-in is a signed demo cookie,
- data is stored as JSON files in `./.demo-data`,
- uploaded images are stored on local disk next to the demo data,
- AI replies come from a mock storyteller.

Demo content is labelled in the UI.

## Going live

The full checklist, including migration order, Vercel settings and a post-deploy smoke test (`scripts/smoke.sh`), is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The short version:

1. Create a Supabase project. Apply the migrations in `supabase/migrations` in order, using `supabase db push` or the SQL editor.
2. In Supabase Auth, set the Site URL to your app URL. Add `<app-url>/auth/callback` as a redirect URL.
3. Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `ANTHROPIC_API_KEY`.
4. Run `npm run dev`. The Settings page shows which engines are live and includes a "Test AI connection" button.

### Play free with a local model

Don't want to pay for API credits? Install [Ollama](https://ollama.com), run `ollama pull qwen3:8b`, set `LOCAL_AI_MODEL=qwen3:8b` in `.env.local`, and pick **Local model, free** under Settings → Storyteller. Claude stays available as an option. Full steps and model picks for your hardware: [docs/LOCAL_AI.md](docs/LOCAL_AI.md).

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
| `bash scripts/smoke.sh <url>` | Post-deploy check: schema up to date, live engines, auth gate |
| `npm run test:e2e` | Playwright end-to-end tests against a demo-mode production build (`PW_CHANNEL=chrome` uses a system Chrome) |

## Credentials needed for production

| Service | Used for | Env vars |
|---|---|---|
| Supabase | Auth, Postgres, Storage | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (plus `SUPABASE_SERVICE_ROLE_KEY` later for background jobs) |
| Anthropic | Story AI (narration, dialogue, choices, memory) | `ANTHROPIC_API_KEY`, optional `AI_MODEL` |
| Vercel | Hosting | None in code; connect the repo |
