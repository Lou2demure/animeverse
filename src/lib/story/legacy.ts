import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { loadStoryCatalog } from "./catalog";
import { buildFrame, buildHeader } from "./legacy-build";
import type { LegacyStory } from "./legacy-format";

/**
 * Stories played with the old AI storyteller, read back as they were played.
 *
 * The storyteller is gone, but its stories are the user's: every saved line
 * is still shown, read-only, on the stage saved after its turn. This only
 * reads. It never writes to a story and never calls an AI.
 */
const ALL_MESSAGES = 1_000_000;

export async function loadLegacyStory(repo: DataRepository, storyId: string): Promise<LegacyStory | null> {
  const state = await repo.getStory(storyId, { messageLimit: ALL_MESSAGES });
  if (!state) return null;
  const { session } = state;
  const [stages, catalog] = await Promise.all([repo.getTurnStages(storyId), loadStoryCatalog(repo, state, { withDisplay: true })]);

  const byTurn = new Map(stages.map((s) => [s.turn, s]));
  const frames = Array.from({ length: session.turn }, (_, i) => {
    const turn = i + 1;
    // A turn without a saved stage (very old stories) keeps the nearest earlier one.
    const saved = byTurn.get(turn) ?? (turn === session.turn ? session : stages.findLast((s) => s.turn < turn));
    return buildFrame(state, turn, catalog, { stage: saved?.stage ?? null, locationId: saved?.locationId ?? session.locationId });
  });

  return {
    id: session.id,
    scenarioId: session.scenarioId,
    title: session.title,
    header: buildHeader(state, catalog),
    ending: session.ending ?? null,
    frames,
  };
}
