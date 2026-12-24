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
- **Keep playing the previous scene's music** (the default): whatever was playing continues. Starting in the middle of a story, the player works out which music should be playing.
- **No music here**: the music fades out (1.2 s).
- Environmental sounds loop with a 0.9 s fade, or play once on arrival (loop off). Up to six per scene.
- Dialogue lines and Auto/Skip never touch the music; only a change of scene does.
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

## Character voices

Short voice clips ("barks") that play now and then while a character speaks, like the voiced reactions in commercial visual novels. Phase 2 of the media plan.

**Where they live.** A voice clip is a sound like any other: an `audio_assets` row (category `voice`, plus `character_id` and `voice_emotion`, migration 0024) and a file in the private `audio-assets` bucket, uploaded through the same checks (real file type, duplicates, signed direct upload on Supabase). Each character has its own library; deleting the character deletes its clips and their files. Voice clips stay out of the Audio library and the scene pickers, and count toward the same 250 MB audio total. Limits: 5 MB per clip, 100 clips per character. The same file can be used by two characters (duplicates are checked per character).

**Emotions.** Normal, Happy, Sad, Angry, Embarrassed, Surprised, Confused, Excited, Laughing, Crying, Questioning, Greeting, Disappointed, Shy, Special reactions. A dialogue line's emotion comes from the expression it already has (the same one the sprite shows), mapped by `src/lib/voice/emotions.ts` (e.g. "blushing" → Embarrassed, "smug_grin" → Happy). Only when the expression is missing or neutral do text cues help: a question → Questioning, "Hello" / "Good morning" → Greeting, "haha" → Laughing. Nothing overrides an expression the creator chose.

**Choosing a clip** (`src/lib/voice/select.ts`, used by the player, replays and "Test the voice"):

1. Only a character's spoken dialogue speaks (not narration, thoughts or the player's lines), and only if that character has clips.
2. A clip chosen by hand for the line always plays (if it still exists).
3. Otherwise the frequency setting decides whether this line speaks: Rarely 15%, Occasionally 40% (default), Frequently 75%, Every line 100%. The chances are in one table, `VOICE_FREQUENCIES`.
4. The clip comes from the line's emotion, else one related category (Laughing → Happy, Crying → Sad, Shy ↔ Embarrassed, Questioning ↔ Confused…), else Normal. With no clips there, the line just shows.
5. Random, but never the clip that character played last, and a category with several clips skips up to half of its most recent ones, so it cycles. A category with one clip repeats. Each character has its own history for the current session.

**Playback.** One voice at a time. A new line fades the previous voice out (about 0.1 s); each line speaks at most once, however often the screen re-renders. Skip jumps to the end without speaking. Auto waits for a voice to finish before moving on. Rapid clicking just cuts each voice short. Voices use their own channel: volume, on/off and mute in Settings → Sound and music or the player's Audio menu, independent of music, effects and ambience.

**Choosing a clip for one line.** An open dialogue block in the script editor (and a line in a replay) shows "Voice for this line": Automatic (with the emotion it would use) or any of that character's clips, plus Play. In the script editor the choice is saved on the block (`voiceClipId`); in a replay of an old AI story it's saved on the recorded line.

**Not included.** Duplicating a character doesn't copy its voice clips (the copy starts with an empty voice library).

## Dialogue audio (recordings on text blocks)

The creator's own recordings, attached to single blocks in the script editor. No text-to-speech, no AI: every file is uploaded by the creator.

**Two uses, one per block.** A **full dialogue recording** is the whole line spoken; a **short voice clip** is a laugh, gasp, sigh, greeting or other short reaction that goes with the text. Any block type can have one (dialogue, narration, player). Either one replaces the automatic character voice for that block, so the two never play together.

**In the editor.** An open block shows "Audio for this block (optional)": Add audio (MP3, WAV, OGG or M4A), hear the chosen file before attaching it, pick the use, Attach. An attached file shows its name and length, plays and pauses, can switch use, be replaced (the new file is previewed first) or removed. Closed blocks show a small "Recording: name" or "Voice clip: name" line. The block only stores `audio: { assetId, kind }` in the script (`story_scripts.content`), saved with every other change; the editor's preview plays it too.

**Where the files live.** Like every other sound: an `audio_assets` row (category `dialogue`, migration 0026) and a file in the private `audio-assets` bucket, through the same upload checks (real file type, size, duplicates, signed direct upload on Supabase). They stay out of the Audio library and count toward the same 250 MB audio total; limits are 15 MB per file and 3,000 files (`MAX_DIALOGUE_AUDIO_FILES`). Uploading the same file twice reuses it. Removing or replacing a block's audio, or deleting a story, never deletes the file at once (undo, and other blocks may share it): `pruneDialogueAudio` deletes files no story uses once they are more than a day old (`DIALOGUE_AUDIO_GRACE_MS`). It runs after the editor opens and after a story is deleted, using `dialogue_audio_in_use()`.

**Playback** (`AudioEngine.playLine`, `src/components/audio/dialogue-audio.tsx`):

- The audio starts as its block appears. Each visit of a block plays once: re-renders, the backlog, the Audio menu and the like never restart it. Coming back to the block (Back, Restart, Play again) plays it again.
- One at a time. The next block stops a recording (a short fade). A short clip may finish over a following block that has no audio of its own; a block with its own audio always stops the previous one.
- Auto-play waits for the recording or clip to finish. Rapid clicking cuts each one short.
- Only the next two blocks' files are fetched ahead; the rest load as the reader gets there.
- If the browser refuses sound before the first click, the block shows "Press play to hear this line." with a Play button, and the next click anywhere that doesn't move on plays it. A file that fails to load shows a short note and the story carries on.
- Its own channel, **Dialogue audio**: on/off and volume in Settings → Sound and music and in the player's Audio menu, under the master volume and mute, independent of music, effects, ambience and character voices.

## Tests

- `tests/unit/audio.test.ts`: file sniffing, scene audio parsing and resolution, settings, replay frame compatibility, and the upload service (dedupe, limits, replace, delete) on demo storage.
- `supabase/tests/audio_test.sql`: table constraints, scenario save/duplicate of audio, and owner-only access to rows and files.
- `tests/unit/voice.test.ts`, `supabase/tests/voice_test.sql`, `tests/e2e/voice.spec.ts`: character voices (emotion mapping, random choice without repeats, frequencies, manual choices, settings, storage rules, the editor, the player, skip/auto and rapid advance).
- `tests/unit/dialogue-audio.test.ts`, `supabase/tests/dialogue_audio_test.sql`, `tests/e2e/dialogue-audio.spec.ts`: dialogue audio (format, compile, settings, storage, cleanup, the editor's upload/preview/replace/remove, playback once per visit, revisits, the settings, the autoplay fallback, persistence, and no path to the AI).
- `tests/e2e/audio.spec.ts`: library upload/preview/edit/replace/delete, scene assignment, music following the scene with crossfades and no restarts, mute and volume, persistence after reload, interface sounds, the autoplay gate, and a story without audio.
