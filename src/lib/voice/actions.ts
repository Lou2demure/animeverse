"use server";

import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { assignRecordingLineVoice, assignStoryLineVoice } from "@/lib/services/voice";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";

/** Manual voice choices for one dialogue line. No AI, no story engine. */
const id = z.uuid();
const clip = z.uuid().nullable();

/** Chooses (or with null, clears) the voice clip for one line of a story. */
export async function assignStoryLineVoiceAction(sessionId: string, seq: number, clipId: string | null): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(sessionId).success || !Number.isInteger(seq) || !clip.safeParse(clipId).success) return { ok: false, error: "Invalid line." };
  try {
    await assignStoryLineVoice(session, sessionId, seq, clipId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "assignStoryLineVoice");
  }
}

/** Chooses (or clears) the voice clip for one line of a saved replay. */
export async function assignRecordingLineVoiceAction(recordingId: string, turn: number, lineIndex: number, clipId: string | null): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(recordingId).success || !Number.isInteger(turn) || !Number.isInteger(lineIndex) || !clip.safeParse(clipId).success) {
    return { ok: false, error: "Invalid line." };
  }
  try {
    await assignRecordingLineVoice(session, recordingId, turn, lineIndex, clipId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "assignRecordingLineVoice");
  }
}
