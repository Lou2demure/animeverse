"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";
import { MAX_FREE_TEXT, playTurn, startStory, type TurnResult } from "./engine";
import { StoryConflictError } from "./types";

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
