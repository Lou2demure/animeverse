"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";
import { replayPositionSchema } from "./format";

/**
 * Replay Mode's only server calls: remember where a replay was left, start
 * over, delete a recording. None of them touch the AI or the story engine.
 */
const id = z.uuid();

export async function saveReplayPositionAction(recordingId: string, position: unknown): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(recordingId).success) return { ok: false, error: "Invalid recording." };
  const parsed = replayPositionSchema.safeParse(position);
  if (!parsed.success) return { ok: false, error: "Invalid position." };
  try {
    await session.repo.saveReplayPosition(recordingId, { ...parsed.data, savedAt: new Date().toISOString() });
  } catch (err) {
    return toActionError(err, "saveReplayPosition");
  }
  return { ok: true };
}

export async function resetReplayAction(recordingId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(recordingId).success) return { ok: false, error: "Invalid recording." };
  try {
    await session.repo.saveReplayPosition(recordingId, null);
  } catch (err) {
    return toActionError(err, "resetReplay");
  }
  revalidatePath("/stories");
  return { ok: true };
}

export async function deleteRecordingAction(recordingId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(recordingId).success) return { ok: false, error: "Invalid recording." };
  try {
    await session.repo.deleteRecording(recordingId);
  } catch (err) {
    return toActionError(err, "deleteRecording");
  }
  revalidatePath("/stories");
  return { ok: true };
}
