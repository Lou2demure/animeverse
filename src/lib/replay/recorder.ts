import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { applyDeltaToState } from "@/lib/story/delta";
import { loadStoryCatalog } from "@/lib/story/catalog";
import type { StoryState, TurnDelta } from "@/lib/story/types";
import { UserFacingError } from "@/lib/utils/errors";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { buildFrame, buildHeader } from "./build";
import { missingTurns, playDurationSeconds, recordedFrameSchema, type RecordedFrame } from "./format";

/**
 * The recorder. It writes what an AI playthrough already produced into a
 * recording, one scene per turn, right after the turn is saved, so an
 * interrupted session loses nothing. It never calls the AI: it only copies
 * saved lines and resolves saved stage instructions to the art they showed.
 */

const ALL_MESSAGES = 1_000_000;

/** Records the turn that was just saved. `before` is the state the turn was played from. */
export async function recordTurn(repo: DataRepository, storyId: string, before: StoryState, delta: TurnDelta): Promise<void> {
  const recordedAt = new Date().toISOString();
  const after = applyDeltaToState(before, delta, () => crypto.randomUUID(), recordedAt);
  const catalog = await loadStoryCatalog(repo, after, { withDisplay: true });
  const frame = buildFrame(after, delta.turn, catalog, { stage: delta.stage, locationId: delta.locationId, delta, recordedAt });
  const rec = await ensureLiveRecording(repo, after, catalog);
  if (missingTurns(rec.turns, delta.turn - 1).length) await backfill(repo, storyId, rec.id, rec.turns, catalog, delta.turn - 1);
  await repo.putRecordingFrames(rec.id, [{ turn: frame.turn, frame }]);
  await repo.updateRecording(rec.id, { turnCount: delta.turn });
  if (after.session.status === "completed") await finalize(repo, rec.id, after, catalog);
}

/**
 * Makes sure a story's live recording has every scene played so far (filling
 * in any it lacks from the saved story) and, if the story has ended, that it
 * is completed. Returns the recording id.
 */
export async function syncLiveRecording(repo: DataRepository, storyId: string): Promise<{ id: string; state: StoryState; catalog: VisualCatalog }> {
  const state = await repo.getStory(storyId, { messageLimit: 1 });
  if (!state) throw new UserFacingError("Story not found. It may have been deleted.");
  if (state.session.turn < 1) throw new UserFacingError("Begin the story before saving it as a replay.");
  const catalog = await loadStoryCatalog(repo, state, { withDisplay: true });
  const rec = await ensureLiveRecording(repo, state, catalog);
  if (missingTurns(rec.turns, state.session.turn).length) await backfill(repo, storyId, rec.id, rec.turns, catalog, state.session.turn);
  await repo.updateRecording(rec.id, { turnCount: state.session.turn });
  if (state.session.status === "completed" && rec.status !== "completed") await finalize(repo, rec.id, state, catalog);
  return { id: rec.id, state, catalog };
}

/**
 * "Convert current playthrough to script": a permanent copy of the story so
 * far, separate from the live recording, which keeps growing as the story
 * goes on. For a story that has already ended, its completed recording is
 * returned instead of making a duplicate.
 */
export async function snapshotPlaythrough(repo: DataRepository, storyId: string): Promise<{ id: string; created: boolean }> {
  const { id: liveId, state, catalog } = await syncLiveRecording(repo, storyId);
  if (state.session.status === "completed") return { id: liveId, created: false };
  const live = await repo.getRecording(liveId);
  if (!live) throw new Error("Live recording vanished");
  const frames = live.frames.filter((f) => f.turn <= state.session.turn);
  const parsed = parsedFrames(frames);
  const now = new Date().toISOString();
  const id = await repo.createRecording({
    sessionId: storyId,
    scenarioId: state.session.scenarioId,
    kind: "snapshot",
    status: "completed",
    title: `${state.session.title} (saved at turn ${state.session.turn})`,
    header: buildHeader(state, catalog, parsed),
    ending: null,
    turnCount: state.session.turn,
    durationSeconds: playDurationSeconds(parsed.map((f) => f.recordedAt)),
    startedAt: live.startedAt,
    completedAt: now,
  });
  await repo.putRecordingFrames(id, frames);
  return { id, created: true };
}

async function ensureLiveRecording(repo: DataRepository, state: StoryState, catalog: VisualCatalog) {
  const found = await repo.findLiveRecording(state.session.id);
  if (found) return found;
  const id = await repo.createRecording({
    sessionId: state.session.id,
    scenarioId: state.session.scenarioId,
    kind: "live",
    status: "recording",
    title: state.session.title,
    header: buildHeader(state, catalog),
    ending: null,
    turnCount: 0,
    durationSeconds: null,
    startedAt: state.session.createdAt || new Date().toISOString(),
    completedAt: null,
  });
  return { id, status: "recording" as const, turns: [] as number[] };
}

/** Builds the scenes a recording lacks (up to `upTo`) from the saved story: its lines and the stage saved after each turn. */
async function backfill(repo: DataRepository, storyId: string, recordingId: string, have: number[], catalog: VisualCatalog, upTo: number) {
  const turns = missingTurns(have, upTo);
  if (!turns.length) return;
  const [full, stages] = await Promise.all([repo.getStory(storyId, { messageLimit: ALL_MESSAGES }), repo.getTurnStages(storyId)]);
  if (!full) throw new UserFacingError("Story not found. It may have been deleted.");
  const byTurn = new Map(stages.map((s) => [s.turn, s]));
  const frames = turns.map((t) => {
    const saved = byTurn.get(t) ?? (t === full.session.turn ? { stage: full.session.stage, locationId: full.session.locationId, recordedAt: full.session.lastPlayedAt } : null);
    // A turn without a saved stage (very old stories) keeps the nearest earlier one.
    const nearest = saved ?? [...stages].reverse().find((s) => s.turn < t) ?? null;
    return { turn: t, frame: buildFrame(full, t, catalog, { stage: nearest?.stage ?? null, locationId: nearest?.locationId ?? full.session.locationId, recordedAt: saved?.recordedAt ?? null }) };
  });
  await repo.putRecordingFrames(recordingId, frames);
}

async function finalize(repo: DataRepository, recordingId: string, state: StoryState, catalog: VisualCatalog) {
  const rec = await repo.getRecording(recordingId);
  const frames = parsedFrames(rec?.frames ?? []);
  const ending = state.session.ending ?? null;
  await repo.updateRecording(recordingId, {
    status: "completed",
    title: state.session.title,
    header: buildHeader(state, catalog, frames),
    ending,
    turnCount: state.session.turn,
    durationSeconds: playDurationSeconds(frames.map((f) => f.recordedAt)),
    completedAt: new Date().toISOString(),
  });
}

function parsedFrames(rows: { turn: number; frame: unknown }[]): RecordedFrame[] {
  return rows.map((r) => recordedFrameSchema.safeParse(r.frame)).flatMap((p) => (p.success ? [p.data] : []));
}
