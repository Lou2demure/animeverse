# Audio

Phase 1 of the media plan: an audio library, background music and environmental sounds per scene, interface sounds, and the player's own sound settings.

## What lives where

| Thing | Stored in | Owned by |
| --- | --- | --- |
| Sound files | Private Storage bucket `audio-assets`, path `<user id>/audio/<uuid>.<ext>` | The uploader only (RLS on `storage.objects`) |
| Sound details (name, category, tags, duration, size, SHA-256) | `public.audio_assets` | The uploader only (RLS) |
| A scene's music and environmental sounds | `scenario_locations.audio` (jsonb, ≤ 8 KB) | Part of the scenario: saved and duplicated with it |
| The player's volumes, mute, channel switches, interface sound choices | `profiles.settings.audio` (plus a localStorage copy for instant start-up) | The player, across all stories |

Story audio and playback preferences never mix: a story says *what* plays in each scene, the player's settings say *how loud* (or whether) it plays.

Scene audio is read live by location id, like character display settings, so a story picks up music you add later. Each replay frame also stores the resolved audio for its scene (optional field, so old recordings still load and simply play silently).

## Scene music rules

- **Play a track here**: fades in (1.5 s). If the next scene uses the same file, it keeps playing without restarting.
- **Keep playing the previous scene's music** (the default): whatever was playing continues. On a fresh page load the player looks back through earlier turns to find the music that should be playing.
- **No music here**: the music fades out (1.2 s).
- Environmental sounds loop with a 0.9 s fade, or play once on arrival (loop off). Up to six per scene.
- Dialogue lines, choices, saves and Auto/Skip never touch the music; only a change of scene does.
- A deleted sound is skipped: missing music counts as "keep", missing ambience is dropped, a missing interface sound falls back to the built-in one.

## Browsers and autoplay

Browsers block sound until the player interacts with the page. The engine waits for the first click, tap or key press and then starts the current scene's audio once. If the browser still refuses, the player shows "Your browser paused the sound" with an **Enable sound** button; it does not keep retrying in the background.

iOS Safari ignores volume on `<audio>` elements: mute and the on/off switches work there, the sliders do not.

## Uploads, limits and the Supabase free plan

- Formats: MP3, WAV, OGG, M4A, checked by the file's bytes, not its name.
- **15 MB per file**, **150 sounds** and **250 MB** of audio per user. The free plan has 1 GB of Storage for the whole project, shared with images, so these caps keep a handful of users from filling it. Change them in `src/lib/audio/schemas.ts` (and the bucket's `file_size_limit` in migration 0023) if you move to a paid plan.
- The same file is never stored twice: uploads are hashed (SHA-256) and a duplicate returns the existing sound.
- On Supabase, files go straight from the browser to Storage with a one-time signed upload URL (so Vercel's 4.5 MB request limit doesn't apply), then the server re-checks the stored bytes and records them. In demo mode they go through `/api/audio/upload`.
- Playback goes through `/api/files/audio-assets/…`, which checks the owner and redirects to a one-hour signed Storage URL (demo mode serves the bytes with Range support).
- Egress counts against the free plan's 5 GB per month. WAV files are large; MP3 or OGG at 128–192 kbps is a good fit for music.

No paid services or external APIs are used. The built-in interface sounds are synthesized in the browser (Web Audio), so they cost no storage.

## Tests

- `tests/unit/audio.test.ts`: file sniffing, scene audio parsing and resolution, settings, replay frame compatibility, and the upload service (dedupe, limits, replace, delete) on demo storage.
- `supabase/tests/audio_test.sql`: table constraints, scenario save/duplicate of audio, and owner-only access to rows and files.
- `tests/e2e/audio.spec.ts`: library upload/preview/edit/replace/delete, scene assignment, music following the scene with crossfades and no restarts, mute and volume, persistence after reload, interface sounds, the autoplay gate, replays, and a story without audio.
