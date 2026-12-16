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
