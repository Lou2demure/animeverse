# Saved playthroughs and Replay Mode

Generate once, save permanently, replay infinitely. Every AI playthrough is
recorded scene by scene while it is played. A finished story (or any story you
save with **To script**) appears under **Stories → Completed Playthroughs**,
where it can be replayed as often as you like with **no AI requests**.

## What the player sees

- **AI playthrough** badge on the play screen; **Replay · no AI** badge in Replay Mode.
- **To script** (play toolbar) = "Convert current playthrough to script". Saves a
  permanent copy of the story up to now. The AI story carries on, and its own
  recording keeps growing.
- At an ending, **Replay this story** opens the finished recording.
- **Completed Playthroughs** cards: scenario title, cover (first illustration or
  background), characters, ending (or "Saved at scene N"), completion date, play
  time, and whether a replay is possible. Actions: **Replay** (from the start),
  **Continue** (only when a replay was left part-way), **Restart** (forget the
  saved place), **New AI playthrough** (the normal AI path; only when the
  scenario still exists and is ready), **Delete**.
- Replay Mode controls: click / Space / Enter / → for the next line, **Auto**
  and **Pause**, **Skip** (next scene), **Speed** (0.5× to 3×; text and
  auto-play), **Backlog**, **Restart**. No choices, no free text, no branching:
  the decision you made is shown as the line you said.
- Leaving a replay part-way saves the place (scene, line, speed, and for
  checking, the location, background and expressions on screen). Continue
  restores it from the recording.

## How it works

| Piece | File |
|---|---|
| Format (zod schemas, versioning, validation) | `src/lib/replay/format.ts` |
| Turn → frame (lines + resolved stage + per-line speaker art) | `src/lib/replay/build.ts` |
| Recorder: after every turn, fills gaps, finalizes at the ending, snapshots | `src/lib/replay/recorder.ts` |
| Replay loader (parses, reports damaged/missing scenes and deleted art) | `src/lib/replay/load.ts` |
| Replay server actions (save place, restart, delete only) | `src/lib/replay/actions.ts` |
| Reading order (lines, chapter cards, end) | `src/lib/replay/playlist.ts` |
| Replay page and screen | `src/app/replay/[id]/page.tsx`, `src/components/replay/` |
| Shared VN scene (stage + dialogue box + typewriter) | `src/components/scene/vn-scene.tsx` |

- **Recording format.** One row per recording and one frame per turn
  (`story_recordings`, `story_recording_frames`; demo store: `recordings`).
  A frame holds the turn's lines in order (narration, dialogue, the player's
  line, thoughts, arrivals and departures), the **resolved** stage (background,
  each sprite's chosen image, position and placement, illustration), the art for
  each line's speaker expression, the player's decision and the choices that
  were offered, relationship changes with reasons, the event, flags, chapter
  end and ending. Art is stored as a reference (asset id + file URL), never
  copied. The header freezes names, nameplate colours and dialogue theme.
- **Incremental.** `playTurn` records the turn right after saving it. If that
  fails, the turn still succeeds, and the next turn (or To script) fills in the
  missing scenes from the saved story (its lines and the stage saved in
  `story_turn_states`). The same backfill records stories that were played
  before this feature and branches (which inherit their parent's scenes).
- **Completed** only at a real ending (`session.status = completed`), or as a
  snapshot via To script. Each playthrough and each branch has its own
  recording; nothing is overwritten.
- **Independent.** Replay never reads the scenario, characters or story. Edits
  or deletes of those don't change a recording (`session_id`/`scenario_id` are
  set to null on delete). Deleted images show the procedural backdrop or a name
  plate, and the replay says how many are missing. Damaged or missing scenes are
  reported, never regenerated. Recordings from a newer format are refused with a
  message.
- **No AI on the replay path.** `/replay/[id]` is a separate route. Its imports
  never reach `src/lib/ai` (except error types), the story engine, the
  narrator or any provider SDK. `tests/unit/replay.test.ts` walks the import
  graph and fails if that changes.
- **Music, sound and voices.** Each frame stores its scene's resolved music
  and environmental sounds (optional field; older recordings play silently).
  Character voice clips are read live from the cast's voice libraries, like
  art: a deleted clip is skipped. A voice chosen by hand for a line is stored
  on the recorded line (`voiceClipId`, optional). See [AUDIO.md](AUDIO.md).

## Proof that replays are free

- `tests/unit/replay.test.ts`: plays a story to its ending with the demo
  storyteller, then loads and reads the recording **1,000 times**. The AI
  orchestrator is never called and the usage counter doesn't move. Also covers
  incremental recording, To script, the ending, separate playthroughs, branches,
  edits and deletes of the source, backfill, and format validation.
- `tests/e2e/replay.spec.ts`: in the browser, plays to an ending, replays it
  twice to the end, leaves part-way and continues, and checks that Settings →
  "AI this month" is identical before and after.
- On a live deployment: Settings → "AI this month" (or the `ai_requests` table)
  shows no new rows while replaying.
