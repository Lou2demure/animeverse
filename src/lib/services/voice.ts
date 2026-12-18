import "server-only";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import type { AppUser } from "@/lib/data/types";
import { UserFacingError } from "@/lib/utils/errors";

/**
 * Manual voice choices for single dialogue lines. A choice is stored on the
 * line itself: in a story on the message (dialogue_messages.meta), in a
 * replay on the recorded line. Choosing in a story also updates that story's
 * own recording, so its replay plays the same clip.
 *
 * Never imports the AI or the story engine (replays use this too).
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

export async function assignStoryLineVoice(ctx: Ctx, sessionId: string, seq: number, clipId: string | null) {
  const story = await ctx.repo.getStory(sessionId, { messageLimit: 100_000 });
  if (!story) throw new NotFoundError("Story");
  const message = story.messages.find((m) => m.seq === seq);
  if (!message) throw new NotFoundError("Line");
  if (message.kind !== "dialogue" || !message.speakerId) throw new UserFacingError("Only a character's spoken lines can have a voice clip.");
  await checkClip(ctx, message.speakerId, clipId);
  await ctx.repo.setMessageVoice(sessionId, seq, clipId);

  // Keep the story's own recording in step (best effort: the story is what counts).
  try {
    const live = await ctx.repo.findLiveRecording(sessionId);
    if (!live?.turns.includes(message.turn)) return;
    const rec = await ctx.repo.getRecording(live.id);
    const stored = rec?.frames.find((f) => f.turn === message.turn);
    const frame = stored?.frame as FrameJson | undefined;
    if (!frame?.lines) return;
    const turnSeqs = story.messages.filter((m) => m.turn === message.turn).map((m) => m.seq).sort((a, b) => a - b);
    const line = frame.lines.find((l) => l.seq === seq) ?? (frame.lines.every((l) => l.seq === undefined) ? frame.lines[turnSeqs.indexOf(seq)] : undefined);
    if (!line || line.speakerId !== message.speakerId) return;
    setLineVoice(line, clipId);
    await ctx.repo.putRecordingFrames(live.id, [{ turn: message.turn, frame }]);
  } catch (err) {
    console.error("[voice] recording not updated", err);
  }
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
