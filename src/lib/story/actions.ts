"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";
import { MAX_FREE_TEXT, playTurn, startStory, type TurnResult } from "./engine";
import { StoryConflictError } from "./types";
import { snapshotPlaythrough } from "@/lib/replay/recorder";

const id = z.uuid();
const inputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("opening") }),
  z.object({ type: z.literal("choice"), index: z.number().int().min(0).max(3), expectedTurn: z.number().int().min(0) }),
  z.object({ type: z.literal("free"), text: z.string().min(1).max(MAX_FREE_TEXT * 2), expectedTurn: z.number().int().min(0) }),
  z.object({ type: z.literal("continue"), expectedTurn: z.number().int().min(0) }),
]);

export async function startStoryAction(scenarioId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scenarioId).success) return { ok: false, error: "Invalid scenario." };
  let storyId: string;
  try {
    storyId = await startStory(session, scenarioId);
  } catch (err) {
    return toActionError(err, "startStory");
  }
  revalidatePath("/stories");
  revalidatePath("/home");
  redirect(`/play/${storyId}`);
}

export async function playTurnAction(storyId: string, input: unknown): Promise<ActionResult<TurnResult>> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid input." };
  try {
    const result = await playTurn(session, storyId, parsed.data);
    revalidatePath(`/play/${storyId}`);
    revalidatePath("/stories");
    return { ok: true, data: result };
  } catch (err) {
    if (err instanceof StoryConflictError) return { ok: false, error: err.message };
    return toActionError(err, "playTurn");
  }
}

export async function deleteStoryAction(storyId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  try {
    await session.repo.deleteStory(storyId);
  } catch (err) {
    return toActionError(err, "deleteStory");
  }
  revalidatePath("/stories");
  revalidatePath("/home");
  return { ok: true };
}

/** Branches the story at its current point and opens the copy. */
export async function branchStoryAction(storyId: string, atTurn?: number): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  if (atTurn !== undefined && !(Number.isInteger(atTurn) && atTurn >= 1)) return { ok: false, error: "Invalid turn." };
  let newId: string;
  try {
    const story = await session.repo.getStory(storyId, { messageLimit: 1 });
    if (!story) return { ok: false, error: "Story not found. It may have been deleted." };
    const base = story.session.title.replace(/ \(branch, turn \d+\)$/, "");
    const turn = atTurn ?? story.session.turn;
    if (turn > story.session.turn) return { ok: false, error: "That turn hasn't happened yet." };
    newId = await session.repo.branchStory(storyId, `${base} (branch, turn ${turn})`, atTurn);
  } catch (err) {
    return toActionError(err, "branchStory");
  }
  revalidatePath("/stories");
  revalidatePath("/home");
  redirect(`/play/${newId}`);
}

export async function saveStoryPointAction(storyId: string, name: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  try {
    await session.repo.saveStoryPoint(storyId, String(name ?? "").slice(0, 200));
  } catch (err) {
    return toActionError(err, "saveStoryPoint");
  }
  revalidatePath(`/play/${storyId}`);
  return { ok: true };
}

export async function deleteStorySaveAction(storyId: string, saveId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success || !id.safeParse(saveId).success) return { ok: false, error: "Invalid save." };
  try {
    await session.repo.deleteStorySave(storyId, saveId);
  } catch (err) {
    return toActionError(err, "deleteStorySave");
  }
  revalidatePath(`/play/${storyId}`);
  return { ok: true };
}

/**
 * Loads a save without overwriting anything: the story is branched from the
 * save's turn and the copy opens. A save of the current point just stays.
 */
export async function loadStorySaveAction(storyId: string, saveId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success || !id.safeParse(saveId).success) return { ok: false, error: "Invalid save." };
  let newId: string;
  try {
    const story = await session.repo.getStory(storyId, { messageLimit: 1 });
    if (!story) return { ok: false, error: "Story not found. It may have been deleted." };
    const save = story.saves?.find((x) => x.id === saveId);
    if (!save) return { ok: false, error: "That save no longer exists." };
    if (save.turn === story.session.turn && story.session.status === "active") return { ok: false, error: "You're already at this point." };
    const base = story.session.title.replace(/ \((branch, turn \d+|loaded: .*)\)$/, "");
    newId = await session.repo.branchStory(storyId, `${base} (loaded: ${save.name})`, save.turn);
  } catch (err) {
    return toActionError(err, "loadStorySave");
  }
  revalidatePath("/stories");
  revalidatePath("/home");
  redirect(`/play/${newId}`);
}

/**
 * "Convert current playthrough to script": saves the story so far as a
 * permanent replay (no AI needed to watch it). The story itself carries on.
 * Makes no AI calls.
 */
export async function convertPlaythroughAction(storyId: string): Promise<ActionResult<{ recordingId: string; created: boolean }>> {
  const session = await requireSession();
  if (!id.safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  try {
    const res = await snapshotPlaythrough(session.repo, storyId);
    revalidatePath("/stories");
    return { ok: true, data: { recordingId: res.id, created: res.created } };
  } catch (err) {
    return toActionError(err, "convertPlaythrough");
  }
}
