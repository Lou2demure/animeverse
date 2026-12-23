import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { buildFrame, buildHeader } from "@/lib/replay/build";
import { missingTurns, parseRecording, playDurationSeconds, recordedFrameSchema, RecordingUnreadableError, type RecordedFrame, type Recording } from "@/lib/replay/format";
import { loadStoryCatalog } from "./catalog";

/**
 * Stories played with the old AI storyteller, read back as they were played.
 *
 * The storyteller is gone, but its stories are the user's: every saved line
 * is still shown, read-only, in the Replay player. A turn that was recorded
 * is shown exactly as recorded; a turn played before recording existed is
 * put together in memory from the saved lines and the stage saved after that
 * turn. This only reads. It never writes to a story or a recording and never
 * calls an AI.
 */
export type LegacyStory = { scenarioId: string | null; recording: Recording; problems: string[] };

const ALL_MESSAGES = 1_000_000;

export async function loadLegacyStory(repo: DataRepository, storyId: string): Promise<LegacyStory | null> {
  const state = await repo.getStory(storyId, { messageLimit: ALL_MESSAGES });
  if (!state) return null;
  const { session } = state;
  const [stages, live, catalog] = await Promise.all([repo.getTurnStages(storyId), repo.findLiveRecording(storyId), loadStoryCatalog(repo, state, { withDisplay: true })]);
  const stored = live ? await repo.getRecording(live.id) : null;
  const problems: string[] = [];

  const frames: RecordedFrame[] = [];
  let position: Recording["position"] = null;
  if (stored) {
    try {
      const parsed = parseRecording({ ...stored, turnCount: 0 });
      frames.push(...parsed.recording.frames.filter((f) => f.turn <= session.turn));
      position = parsed.recording.position;
    } catch (err) {
      // An unreadable recording is no loss here: the scenes are rebuilt from the saved story below.
      if (!(err instanceof RecordingUnreadableError)) throw err;
    }
  }
  const byTurn = new Map(stages.map((s) => [s.turn, s]));
  for (const turn of missingTurns(frames.map((f) => f.turn), session.turn)) {
    const saved = byTurn.get(turn) ?? (turn === session.turn ? { stage: session.stage, locationId: session.locationId, recordedAt: session.lastPlayedAt } : null);
    // A turn without a saved stage (very old stories) keeps the nearest earlier one.
    const nearest = saved ?? [...stages].reverse().find((s) => s.turn < turn) ?? null;
    const frame = recordedFrameSchema.safeParse(
      buildFrame(state, turn, catalog, { stage: nearest?.stage ?? null, locationId: nearest?.locationId ?? session.locationId, recordedAt: saved?.recordedAt ?? null }),
    );
    if (frame.success) frames.push(frame.data);
    else problems.push(`Scene ${turn} couldn't be read and was skipped.`);
  }
  frames.sort((a, b) => a.turn - b.turn);

  return {
    scenarioId: session.scenarioId,
    problems,
    recording: {
      id: session.id,
      kind: "live",
      status: session.status === "completed" ? "completed" : "recording",
      title: session.title,
      header: buildHeader(state, catalog, frames),
      ending: session.ending ?? null,
      turnCount: session.turn,
      durationSeconds: playDurationSeconds(frames.map((f) => f.recordedAt)),
      completedAt: null,
      position,
      frames,
    },
  };
}
