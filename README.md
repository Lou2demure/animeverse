# Animeverse

Animeverse is a platform where people create their own characters, write their own scenarios and dialogue, and turn their scripts into playable anime-style visual novels. Every image is uploaded and every line is written by the creator; stories never use AI.

How stories work: [docs/STORY_EDITOR.md](docs/STORY_EDITOR.md). Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). History and decisions: [docs/HANDOFF.md](docs/HANDOFF.md).

## Quick start (demo mode, no credentials)

```bash
npm install
npm run dev
# open http://localhost:3000 and choose "Begin your story"
```

With no Supabase credentials, the app runs in **demo mode**:

- sign-in is a signed demo cookie,
- data is stored as JSON files in `./.demo-data`,
- uploaded images are stored on local disk next to the demo data.

Demo content is labelled in the UI.

## Going live

The full checklist, including migration order, Vercel settings and a post-deploy smoke test (`scripts/smoke.sh`), is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). The short version:

1. Create a Supabase project. Apply the migrations in `supabase/migrations` in order, using `supabase db push` or the SQL editor.
2. In Supabase Auth, set the Site URL to your app URL. Add `<app-url>/auth/callback` as a redirect URL.
3. Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. An Anthropic key is optional (see below).
4. Run `npm run dev`. The Settings page shows whether live data is on.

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
| Anthropic (optional) | Only "Describe with AI" on character art. Stories don't use it | `ANTHROPIC_API_KEY`, optional `AI_MODEL` |
| Vercel | Hosting | None in code; connect the repo |
