"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { pruneDialogueAudio } from "@/lib/services/audio";
import { copyStoryThumbnail, removeStoryThumbnail, removeThumbnailFile } from "@/lib/services/story-thumbnails";
import { loadLegacyStory } from "@/lib/story/legacy";
import type { DataRepository } from "@/lib/data/repository";
import { characterInputSchema } from "@/lib/data/schemas";
import type { LegacyStory } from "@/lib/story/legacy-format";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";
import { DEFAULT_PLAYER_NAME, emptyScript, MAX_CAST, MAX_SCRIPT_BYTES, parseScript, scriptInputSchema, scriptPositionSchema, ScriptUnreadableError, type SaveScriptResult } from "./format";
import { scriptFromLegacyStory } from "./from-legacy-story";

/** Server calls for the script editor and player. None of them use AI. */
const id = z.uuid();
const INVALID: { ok: false; error: string } = { ok: false, error: "Invalid story." };

function revalidateLists() {
  revalidatePath("/stories");
  revalidatePath("/home");
}

const newStorySchema = scriptInputSchema.pick({ title: true, description: true }).extend({ cast: z.array(id).max(MAX_CAST) });

/** Makes an empty story with these characters. The page then adds the thumbnail and opens the editor. */
export async function createStoryAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  const { repo } = await requireSession();
  const parsed = newStorySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  try {
    const own = new Set((await repo.listCharacters({ limit: 1000 })).map((c) => c.id));
    const cast = [...new Set(parsed.data.cast)].filter((c) => own.has(c));
    const newId = await repo.createScript(null, { title: parsed.data.title, description: parsed.data.description, playerName: DEFAULT_PLAYER_NAME, content: emptyScript(cast) });
    revalidateLists();
    return { ok: true, data: { id: newId } };
  } catch (err) {
    return toActionError(err, "createStory");
  }
}

/** Makes a character from just a name, without leaving the story. Everything else can be filled in later. */
export async function quickCreateCharacterAction(name: string): Promise<ActionResult<{ id: string }>> {
  const { repo } = await requireSession();
  const parsed = characterInputSchema.safeParse({ name });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Give your character a name" };
  try {
    const newId = await repo.saveCharacter(null, parsed.data);
    for (const p of ["/characters", "/home", "/assets"]) revalidatePath(p);
    return { ok: true, data: { id: newId } };
  } catch (err) {
    return toActionError(err, "quickCreateCharacter");
  }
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
    newId = await copyToScript(repo, story);
  } catch (err) {
    return toActionError(err, "copyStoryToScript");
  }
  revalidateLists();
  redirect(`/stories/${newId}/edit`);
}

async function copyToScript(repo: DataRepository, { title, scenarioId, header, frames }: LegacyStory): Promise<string> {
  const [scenario, characters, images, backgrounds, illustrations] = await Promise.all([
    scenarioId ? repo.getScenario(scenarioId) : null,
    repo.listCharacters({ limit: 1000 }),
    repo.listAllCharacterImages(),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
  ]);
  const input = scriptFromLegacyStory({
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
