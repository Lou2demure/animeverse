# Stories: the script editor and player

Since 2026-12-23 stories are written by hand. There is no AI storyteller: writing, saving, previewing and playing a story never calls an AI, needs no API key and costs nothing (`tests/unit/no-ai.test.ts` fails if any of those pages or actions can reach an AI client).

## What people see

- **New story** (`/stories/new`) takes two steps: a title with an optional description and thumbnail, then the characters. Several can be picked, and a new one can be made there from a name and a picture. Creating the story opens the editor (`/stories/[id]/edit`) with those characters ready to speak. More can join later (**Characters in this story**).
- A story is a list of **scenes**; a scene is a list of **blocks**, played top to bottom:
  - **Character dialogue**: speaker, optional expression or pose (one of the character's uploaded images; otherwise their default image), text.
  - **Scene narration**: text only, no name or portrait.
  - **Player dialogue**: text, shown under the player's name ("You" unless changed in the story settings).
- Any block can also change the background, set who is on screen, show an illustration (on the scene or full screen), or carry its own uploaded audio: a full recording of the line or a short voice clip (see [AUDIO.md](AUDIO.md#dialogue-audio-recordings-on-text-blocks)).
- Blocks and scenes can be added anywhere, duplicated, deleted (with undo) and reordered by dragging, by keyboard or with the arrow buttons. Blocks can move to another scene.
- Next to the script (or inside the open block on small screens) the scene is drawn as it will look. **Preview** opens the real player over the editor, from any block or scene, with unsaved changes included.
- A story can have its own **thumbnail** (PNG, JPG or WebP), uploaded, replaced or removed next to its title in the editor. Cards crop it to 16:9 and never stretch it. Without one, a drawn placeholder is shown, picked by the story's id.
- The player (`/play/[id]`) shows one line per click, Space or Enter, scene after scene (Back or ← goes to the previous line), and remembers where the reader stopped. Stories are linear: no choices, no branches.

## Importing a script

**Import Script** at the top of the editor turns pasted text into ordinary blocks (`src/lib/scripts/import.ts`, a pure function; the window is `src/components/scripts/import-dialog.tsx`).

```
[Scene: School Classroom]
[Character] Kobato Hasegawa: Good morning!
[Scene Narration] The classroom is unusually quiet.
[Player] Did something happen?
```

- `[Scene: Name]` starts a scene; everything after it goes there until the next heading. Text without a heading goes into the open scene.
- Lines without a tag continue the block above, and blank lines inside a block are kept as paragraphs. Near misses such as `[Narrator]` or a typo are understood where the meaning is clear, and the window says what it did. Anything it can't read is listed with its line number.
- Names match the user's characters whatever their case and spacing. An unknown name is never guessed and never becomes a new character: the user picks one, or leaves the speaker empty.
- The preview shows the counts and the blocks before anything changes. The import is one change to the script, so one Undo takes it back. No artwork is chosen.

## Arranging a scene

The scene next to the script can be edited by hand, like pictures in a presentation (`src/components/scripts/scene-arranger.tsx`; the arithmetic and the script changes are pure functions in `src/lib/scripts/arrange.ts`).

- Select a character or illustration, drag it anywhere, pull a corner to resize it. Arrow keys move (Shift: bigger steps), + and − resize, Escape deselects. On touch screens the first tap selects, so swiping still scrolls the page. Clicking a selected item picks what lies underneath it.
- **Edit scene** opens the same canvas full size (`SceneEditorView`), block by block. It is drawn from the same `compileScript` output, with the same sprite, picture and dialogue box components as the player. The dialogue box never takes clicks, fades while something is dragged and can be hidden.
- **Objects** are pictures that need no character. Paste one (Ctrl+V or ⌘V) on the scene, drop a file where it should go, use **Upload image**, or pick one from the library. This also works in a scene without blocks. Pasting text into a text field stays a text paste. When the clipboard has no picture, the scene says so and offers the upload.
- An uploaded object belongs to the scene until **Save to library**. It is a row in `illustrations` with the reserved tag `scene-only`; the file is named by its content, so using the same picture again stores nothing new. Assets → Illustrations lists these apart under the library, where they can be kept or deleted. Taking an object off a scene never deletes its file.
- **Turn** an object with the round handle above it (Shift: steps of 15°), the toolbar, or `,` and `.`. The angle is stored as `rotation`, in degrees.
- The toolbar under the scene appears with a selection: replace image, smaller, larger, reset, backward, forward, duplicate, delete.
- **Layers** (`scene.layers`, ids back to front) belong to the scene. Until they are changed, the speaker is in front of the other characters and illustrations are in front of everyone. Once changed, the order stays whoever speaks.
- **Deleting a character** takes them off screen from that block on (`block.leaves`), even if they speak; their lines stay, and *Bring back* undoes it. **Duplicating a character** makes a still copy (a picture with `characterId`), because a character is on screen only once.
- **Characters** have one place and size per scene (`scene.layout`). *Move from block N on* stores a move on that block instead (`block.layout`), which lasts until the scene ends or a later block moves them again. Changing the expression never moves anyone. A new scene starts with the default places; a button copies the places the previous scene ended with, and duplicating a scene keeps them. **Reset** goes back to the default.
- **Illustrations** (`pictures` on a scene or block) show for the whole scene, from a block on (`stays`), or with one block; on any layer. They keep the artwork's proportions unless the lock is opened, which stores a `ratio`.
- Backgrounds and full-screen illustrations (`illustrationId`) fill the scene and can't be dragged. **Make it movable** turns a full-screen illustration into one on the scene.
- Everything is stored in % of the 16:9 stage, inside the script's JSON. All fields are optional, so older stories look the same as before and no migration was needed.

## Rules for what is on screen

One pure function decides, `compileScript` (`src/lib/scripts/compile.ts`). The player, the preview and the stills all use it.

- The background stays until a scene or block changes it, across scenes. Music and environmental sounds are set per scene (**Music and sounds**, `scene.audio`) and go on until a later scene changes them. The look of the dialogue box is chosen in the story's details (`content.theme`).
- A character appears when they first speak in a scene and stays until it ends. "Who is on screen" overrides this from a block on. Four fit; whoever has been silent longest leaves.
- Where a character stands: where they were dragged in this scene, else the place's setting for them (older stories only), else the character's own default, else an automatic slot.
- Blocks without text are skipped, but what they set up still applies.
- Anything deleted later (image, background, character) falls back and is reported in the editor. A story always plays.

## Where it lives

| Piece | File |
|---|---|
| Format, limits, validation (zod) | `src/lib/scripts/format.ts` |
| Script → lines, stage and sound | `src/lib/scripts/compile.ts` |
| The art a script can use (the signed-in user's own) | `src/lib/scripts/catalog.ts` |
| Server actions | `src/lib/scripts/actions.ts` |
| Editor, pickers, autosave, player | `src/components/scripts/` |
| Thumbnail upload and files | `src/components/scripts/thumbnail-editor.tsx`, `src/lib/services/story-thumbnails.ts` |
| Table `story_scripts` (one row per story, content as jsonb, RLS) | `supabase/migrations/20261223000025_story_scripts.sql` |

**Saving.** Changes save about a second after typing stops. Each save names the revision it is based on; if another tab saved in between, nothing is overwritten and the editor asks. Until the server confirms, the work is also kept in the browser (localStorage) and restored on the next visit. Failed saves retry by themselves.

**Thumbnails.** `story_scripts.thumbnail_path` points at one WebP (up to 1280 px, original proportions) under `<user_id>/story-thumbnails/` in `scene-assets` (`src/lib/services/story-thumbnails.ts`). It saves the moment it is uploaded, outside the script's revision, so it can't conflict with autosave. Replacing, removing or deleting the story removes the file; duplicating a story copies it. `StoryCover` (`src/components/library/story-cover.tsx`) draws it everywhere.

## Scenarios

Scenarios were removed from the app on 2026-12-29: stories are created directly. No data was deleted and no migration was needed. A story made from a scenario keeps its `scenario_id` and still gets its places, their music, the theme, the cast and the protagonist's name from it. Old addresses (`/scenarios…`, `/explore`) lead to Stories.

## Stories from the AI storyteller

Nothing was deleted or converted. `story_sessions` and all its tables stay as they were. Those stories are listed under **Earlier stories**, and `/play/[id]` shows them read-only from start to finish (`src/lib/story/legacy.ts` puts the scenes together from the saved lines, without writing; `src/components/story/legacy-story-reader.tsx` shows them). **Copy to editor** makes a new, editable script from one (`src/lib/scripts/from-legacy-story.ts`); the original stays.

Saved replays of those stories (the "Completed playthroughs" list, `/replay/[id]` and the tables `story_recordings` and `story_recording_frames`) were removed on 2026-12-26; migration `0029` drops the tables. Any story can still be played again from the beginning.

The database functions of the old engine (`start_story`, `apply_story_turn`, `branch_story`, …) are still there but unused. Removing them, or the tables, is a separate decision for Louis.
