# Saved playthroughs and Replay Mode

Playthroughs from the AI storyteller (removed on 2026-12-23) were recorded scene by scene. The recordings are kept and can be replayed as often as you like. No new ones are made; stories written in the [script editor](STORY_EDITOR.md) are simply played.

## What people see

- **Stories → Completed playthroughs**: Replay, Continue (when left part-way), Restart, **Copy to editor**, Delete.
- **Stories → Earlier stories**: every old story, finished or not, readable from start to finish in the same screen.
- Controls: click / Space / Enter / → for the next line, Auto and Pause, Skip (next scene), Speed, Backlog, Restart. The decision that was made is shown as the line that was said.

## How it works

| Piece | File |
|---|---|
| Format (zod schemas, versioning, validation) | `src/lib/replay/format.ts` |
| Old story turn → frame, for turns that were never recorded (in memory only) | `src/lib/replay/build.ts`, `src/lib/story/legacy.ts` |
| Loader (reports damaged or missing scenes and deleted art) | `src/lib/replay/load.ts` |
| Server actions (save place, restart, delete, voice choice) | `src/lib/replay/actions.ts` |
| Reading order | `src/lib/replay/playlist.ts` |
| Page and screen | `src/app/replay/[id]/page.tsx`, `src/components/replay/` |

- One row per recording and one frame per turn (`story_recordings`, `story_recording_frames`). A frame holds the lines in order, the resolved stage, the art of each speaker, the scene's audio and what changed. Art is a reference, never a copy.
- A recording doesn't depend on its scenario, characters or story. Deleted images show the backdrop or a name plate. Damaged scenes are reported, never made up. Recordings from a newer format are refused with a message.
- Tests: `tests/unit/replay.test.ts`, `tests/unit/legacy-stories.test.ts` and `tests/e2e/replay.spec.ts`, using `tests/fixtures/legacy-ai-stories.json`, which the old storyteller really wrote.
