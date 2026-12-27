"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { pruneDialogueAudio } from "@/lib/services/audio";
import { copyStoryThumbnail, removeStoryThumbnail, removeThumbnailFile } from "@/lib/services/story-thumbnails";
import { loadLegacyStory } from "@/lib/story/legacy";
import { loadReplay } from "@/lib/replay/load";
import type { DataRepository } from "@/lib/data/repository";
import type { RecordedFrame, RecordingHeader } from "@/lib/replay/format";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";
import { DEFAULT_PLAYER_NAME, emptyScript, MAX_SCRIPT_BYTES, parseScript, scriptInputSchema, scriptPositionSchema, ScriptUnreadableError, type SaveScriptResult } from "./format";
import { scriptFromRecording } from "./from-recording";

/** Server calls for the script editor and player. None of them use AI. */
const id = z.uuid();
const INVALID: { ok: false; error: string } = { ok: false, error: "Invalid story." };

function revalidateLists() {
  revalidatePath("/stories");
  revalidatePath("/home");
}

/** Starts an empty story in a scenario and opens it in the editor. */
export async function createScriptAction(scenarioId: string): Promise<ActionResult> {
  const { repo } = await requireSession();
  if (!id.safeParse(scenarioId).success) return { ok: false, error: "Invalid scenario." };
  let newId: string;
  try {
    const scenario = await repo.getScenario(scenarioId);
    if (!scenario) return { ok: false, error: "Scenario not found. It may have been deleted." };
    newId = await repo.createScript(scenarioId, { title: scenario.title, description: "", playerName: DEFAULT_PLAYER_NAME, content: emptyScript() });
  } catch (err) {
    return toActionError(err, "createScript");
  }
  revalidateLists();
  redirect(`/stories/${newId}/edit`);
}

/**
 * Autosave. Returns the new revision, or the stored one when something else
 * saved in between (the editor then asks instead of overwriting).
 */
export async function saveScriptAction(scriptId: string, expectedRevision: number, editorId: string, input: unknown): Promise<ActionResult<SaveScriptResult>> {
  const { repo } = await requireSession();
  if (!id.safeParse(scriptId).success || !id.safeParse(editorId).success || !Number.isInteger(expectedRevision)) return INVALID;
  const parsed = scriptInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "This story couldn't be saved." };
  if (Buffer.byteLength(JSON.stringify(parsed.data.content)) > MAX_SCRIPT_BYTES) return { ok: false, error: "This story is too long to save. Split it into two stories." };
  try {
    return { ok: true, data: await repo.saveScript(scriptId, expectedRevision, editorId, parsed.data) };
  } catch (err) {
    return toActionError(err, "saveScript");
  }
}

export async function saveScriptPositionAction(scriptId: string, position: unknown): Promise<ActionResult> {
  const { repo } = await requireSession();
  if (!id.safeParse(scriptId).success) return INVALID;
  const parsed = scriptPositionSchema.nullable().safeParse(position);
  if (!parsed.success) return { ok: false, error: "Invalid position." };
  try {
    await repo.saveScriptPosition(scriptId, parsed.data);
  } catch (err) {
    return toActionError(err, "saveScriptPosition");
  }
  return { ok: true };
}

/** Takes the story back to the placeholder. (Uploading goes through /api/assets/upload.) */
export async function removeScriptThumbnailAction(scriptId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scriptId).success) return INVALID;
  try {
    await removeStoryThumbnail(session, scriptId);
  } catch (err) {
    return toActionError(err, "removeScriptThumbnail");
  }
  revalidateLists();
  return { ok: true };
}

export async function duplicateScriptAction(scriptId: string): Promise<ActionResult> {
  const session = await requireSession();
  const { repo } = session;
  if (!id.safeParse(scriptId).success) return INVALID;
  try {
    const stored = await repo.getScript(scriptId);
    if (!stored) return { ok: false, error: "Story not found. It may have been deleted." };
    const s = parseScript(stored);
    const copyId = await repo.createScript(s.scenarioId, { title: `${s.title.slice(0, 113)} (copy)`, description: s.description, playerName: s.playerName, content: s.content });
    // The story itself is copied by now; a thumbnail that can't be is no reason to report a failure.
    if (s.thumbnailPath) await copyStoryThumbnail(session, s.thumbnailPath, copyId).catch((e) => console.error("[duplicateScript] thumbnail", e));
  } catch (err) {
    if (err instanceof ScriptUnreadableError) return { ok: false, error: err.message };
    return toActionError(err, "duplicateScript");
  }
  revalidateLists();
  return { ok: true };
}

export async function deleteScriptAction(scriptId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scriptId).success) return INVALID;
  try {
    await removeThumbnailFile(await session.repo.deleteScript(scriptId));
  } catch (err) {
    return toActionError(err, "deleteScript");
  }
  // Its recordings are cleared once nothing else has used them for a day.
  after(() => pruneDialogueAudio(session));
  revalidateLists();
  return { ok: true };
}

/** Copies an old AI story into a new, editable script. The old story stays exactly as it is. */
export async function copyStoryToScriptAction(storyId: string): Promise<ActionResult> {
  const { repo } = await requireSession();
  if (!id.safeParse(storyId).success) return INVALID;
  let newId: string;
  try {
    const story = await loadLegacyStory(repo, storyId);
    if (!story) return { ok: false, error: "Story not found. It may have been deleted." };
    newId = await copyToScript(repo, story.recording.title, story.scenarioId, story.recording.header, story.recording.frames);
  } catch (err) {
    return toActionError(err, "copyStoryToScript");
  }
  revalidateLists();
  redirect(`/stories/${newId}/edit`);
}

/** The same, from a saved recording (its story may be long gone). */
export async function copyRecordingToScriptAction(recordingId: string): Promise<ActionResult> {
  const { repo } = await requireSession();
  if (!id.safeParse(recordingId).success) return { ok: false, error: "Invalid recording." };
  let newId: string;
  try {
    const loaded = await loadReplay(repo, recordingId);
    if (!loaded) return { ok: false, error: "Recording not found. It may have been deleted." };
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const { header, frames, title } = loaded.recording;
    newId = await copyToScript(repo, title, header.scenarioId, header, frames);
  } catch (err) {
    return toActionError(err, "copyRecordingToScript");
  }
  revalidateLists();
  redirect(`/stories/${newId}/edit`);
}

async function copyToScript(repo: DataRepository, title: string, scenarioId: string | null, header: RecordingHeader, frames: RecordedFrame[]): Promise<string> {
  const [scenario, characters, images, backgrounds, illustrations] = await Promise.all([
    scenarioId ? repo.getScenario(scenarioId) : null,
    repo.listCharacters({ limit: 1000 }),
    repo.listAllCharacterImages(),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
  ]);
  const input = scriptFromRecording({
    title,
    header,
    frames,
    known: {
      locations: new Set(scenario?.locations.map((l) => l.id)),
      characters: new Set(characters.map((c) => c.id)),
      images: new Set(Object.values(images).flat().map((i) => i.id)),
      backgrounds: new Set(backgrounds.map((b) => b.id)),
      illustrations: new Set(illustrations.map((i) => i.id)),
    },
  });
  return repo.createScript(scenario?.id ?? null, scriptInputSchema.parse(input));
}
