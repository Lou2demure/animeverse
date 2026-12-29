# Deploying Animeverse

This is the checklist for the first real deployment (Supabase + Vercel, and optionally Anthropic). Demo mode needs none of it.

## 1. Supabase

1. Create a project at supabase.com. Note the **Project URL** and the **anon public key** (Settings → API).
2. Apply every migration in `supabase/migrations`, **in filename order**:
   - with the CLI: `supabase link --project-ref <ref>` then `supabase db push`, or
   - in the SQL editor: paste and run each file in order.

   | Migration | Adds |
   |---|---|
   | `…0001_foundation` | All core tables, RLS, enums |
   | `…0002_storage` | Private storage buckets and owner-only policies |
   | `…0003_authoring_functions` | `save_character`, `save_scenario`, duplicates |
   | `…0004_user_uploaded_visuals` | Backgrounds, illustrations, locations, illustration triggers (removes the old AI-image tables) |
   | `…0005_story_play` | `start_story`, `apply_story_turn` |
   | `…0006_asset_packs` | Asset packs |
   | `…0007_story_chapters` | Chapters in play |
   | `…0008_story_branches` | Branching |
   | `…0009_npc_relationships` | Relationships between characters |
   | `…0010_branch_from_turn` | Per-turn state, branching from earlier turns |
   | `…0011_event_knowledge` | Who knows what (rumours, false beliefs) |
   | `…0012_story_endings` | Story endings (`story_sessions.ending`) |
   | `…0013_story_saves` | Save slots (`story_saves`, `save_story_point`) |
   | `…0014_memory_consolidation` | Merging old minor memories (`character_memories.superseded_turn`) |
   | `…0015_character_agendas` | Character goals and whereabouts (`character_states.whereabouts`) |
   | `…0016_ai_usage` | Usage summary and quota counting (`ai_usage_summary`) |
   | `…0017_security_hardening` | Fixes from Supabase's security advisor |
   | `…0018_branch_keeps_new_chapter` | Branching right after a chapter ended keeps the new chapter |
   | `…0019_character_display` | Visual novel display settings |
   | `…0020_free_local_ai` | Free local-model calls don't count toward the daily AI limit |
   | `…0021_ai_cost_controls` | Hosted AI budgets, credits, limits, alerts, own API keys, batch jobs (see [AI_COSTS.md](AI_COSTS.md)) |
   | `…0022_playthrough_recordings` | Saved playthroughs of the old AI stories (`story_recordings`, `story_recording_frames`). Dropped again by `0029` |
   | `…0023_audio` | Audio library and scene audio (`audio_assets`, private bucket `audio-assets`, `scenario_locations.audio`; see [AUDIO.md](AUDIO.md)) |
   | `…0024_character_voices` | Character voice clips, a feature since removed; still needed (`audio_assets.character_id`, `voice_emotion`, category `voice`; see [AUDIO.md](AUDIO.md#character-voices-removed)) |
   | `…0025_story_scripts` | Stories written in the script editor (`story_scripts`; see [STORY_EDITOR.md](STORY_EDITOR.md)). Only adds a table |
   | `…0026_dialogue_audio` | Recordings and voice clips on text blocks (category `dialogue` on `audio_assets`, function `dialogue_audio_in_use()`; see [AUDIO.md](AUDIO.md#dialogue-audio-recordings-on-text-blocks)). Additive |
   | `…0028_story_thumbnails` | Custom story thumbnails (`story_scripts.thumbnail_path`; files in `scene-assets`). Additive. **Apply before deploying the code that uses it** |
   | `…0029_remove_saved_replays` | **Deletes data**: drops `story_recordings` and `story_recording_frames`. Run it only after the code without saved replays is live, and back the two tables up first |
3. **Auth** → URL configuration: set **Site URL** to the app's URL and add `<app-url>/auth/callback` to **Redirect URLs** (add the Vercel preview pattern too if you use previews, e.g. `https://*-<team>.vercel.app/auth/callback`).
4. **Auth** → Providers: email is on by default. Decide whether to require email confirmation; the app handles both.
5. Storage needs no manual setup: the migrations create the private buckets `character-images` and `scene-assets` (10 MB per file, PNG/JPEG/WebP/GIF) and `audio-assets` (15 MB per file, MP3/WAV/OGG/M4A).

## 2. Anthropic (optional)

Stories never use AI. You only need a key if you want "Describe with AI" on character art to work with hosted Claude. Without one, skip this section; everything else works.

1. In the Claude Console, create a workspace for production (and one for development), set a **workspace spend limit** on each, and create a key in each. Set them as `ANTHROPIC_API_KEY_PRODUCTION` / `ANTHROPIC_API_KEY_DEVELOPMENT` (or one `ANTHROPIC_API_KEY`). The spend limit is the last line of defence if everything else fails.
2. The model is `AI_MODEL` (`claude-opus-5-5`).
3. The budget limits live in the database. See [AI_COSTS.md](AI_COSTS.md).

## 3. Vercel

1. Import the GitHub repository. The Next.js preset needs no build settings.
2. Environment variables (Production and Preview):

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
   | `ANTHROPIC_API_KEY_PRODUCTION` | Optional: Claude API key for the live site (Production only) |
   | `ANTHROPIC_API_KEY_PREVIEW` | Optional separate key for preview deployments |
   | `AI_ALERT_WEBHOOK_URL` | Optional Slack/Discord webhook for spending alerts |
   | `AI_MODEL` | `claude-opus-5-5` (or leave unset) |
   | `DEMO_SESSION_SECRET` | A long random string (`openssl rand -hex 32`) |
   | `DEMO_MODE` | Leave **unset** (setting it to `true` forces demo mode) |

   Never set `SUPABASE_SERVICE_ROLE_KEY` unless a feature needs it (none does yet). It must never get a `NEXT_PUBLIC_` prefix.
3. Function duration: the character and assets pages set `maxDuration = 300` because an image description is one long AI call.
4. Deploy, then put the production URL into Supabase Auth (step 1.3).

## 4. After deploying: smoke test

Run `bash scripts/smoke.sh https://your-app.vercel.app`. It checks:
- `/api/health?deep=1` reports `"schema": "up to date"`. Otherwise it lists the missing migrations.
- auth is `supabase` (not demo mode);
- the landing and login pages load.

Then by hand (about 10 minutes):
1. Sign up, confirm the email if required, and sign in.
2. Create a character, then upload a portrait and one expression in Artwork.
3. Upload a background, and create a pack with the character and the background.
4. On the pack, choose **Start a story with it**, give the story a title and create it.
5. The editor opens. Add dialogue, narration and a player line, pick an expression and change the background. Wait for "Saved", reload: everything is still there.
6. Press **Preview**, then **Play**, and click through to the end.
7. Open an earlier AI story, if you have one, and read it.
8. Sign in as a second user in another browser and check you can't open the first user's story, character or image URLs (you should get 404s).

## Known limits at first deployment

- The Supabase code path has been played end to end against a live Supabase project (sign-in, uploads, scenario builder, turns, chapters, saves, branching, endings) before the script editor existed. Run the smoke test before inviting anyone.
- For local development, Supabase's default **Site URL** is already `http://localhost:3000`, so sign-up confirmation links work without changing Auth settings.
