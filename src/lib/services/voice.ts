import "server-only";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import type { AppUser } from "@/lib/data/types";
import { UserFacingError } from "@/lib/utils/errors";

/**
 * Manual voice choices for lines of a saved replay. A choice is stored on the
 * recorded line itself. (In the script editor the choice is part of the
 * script.)
 */
type Ctx = { user: AppUser; repo: DataRepository };

/** The clip must be one of the speaker's own voice clips. */
async function checkClip(ctx: Ctx, speakerId: string | null, clipId: string | null) {
  if (!clipId) return;
  if (!speakerId) throw new UserFacingError("Only a character's lines can have a voice clip.");
  const clip = await ctx.repo.getAudioAsset(clipId);
  if (!clip || clip.category !== "voice") throw new NotFoundError("Voice clip");
  if (clip.characterId !== speakerId) throw new UserFacingError("That clip belongs to another character's voice.");
}

type FrameLine = { kind?: string; speakerId?: string | null; seq?: number; voiceClipId?: string | null };
type FrameJson = { lines?: FrameLine[] };

function setLineVoice(line: FrameLine, clipId: string | null) {
  if (clipId) line.voiceClipId = clipId;
  else delete line.voiceClipId;
}

export async function assignRecordingLineVoice(ctx: Ctx, recordingId: string, turn: number, lineIndex: number, clipId: string | null) {
  const rec = await ctx.repo.getRecording(recordingId);
  if (!rec) throw new NotFoundError("Recording");
  const stored = rec.frames.find((f) => f.turn === turn);
  const frame = stored?.frame as FrameJson | undefined;
  const line = frame?.lines?.[lineIndex];
  if (!frame || !line) throw new NotFoundError("Line");
  if (line.kind !== "dialogue" || !line.speakerId) throw new UserFacingError("Only a character's spoken lines can have a voice clip.");
  await checkClip(ctx, line.speakerId, clipId);
  setLineVoice(line, clipId);
  await ctx.repo.putRecordingFrames(recordingId, [{ turn, frame }]);
}
