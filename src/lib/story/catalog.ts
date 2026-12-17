import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { buildVisualCatalog, type VisualCatalog } from "@/lib/visuals/catalog";
import type { StoryState } from "./types";

/**
 * The visual catalog for a story: its snapshot plus the user's current art. With `withDisplay`, also the live sprite
 * placement / dialogue theme settings and scene audio (the game screen and
 * the recorder need them; the storyteller doesn't).
 */
export async function loadStoryCatalog(repo: DataRepository, state: StoryState, opts: { withDisplay?: boolean } = {}): Promise<VisualCatalog> {
  const castIds = state.snapshot.cast.map((c) => c.characterId);
  const [images, backgrounds, illustrations, display, audio] = await Promise.all([
    repo.listAllCharacterImages(castIds),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
    opts.withDisplay ? repo.getStageDisplay(state.session.scenarioId, castIds).catch(() => undefined) : undefined,
    // Scene audio: never allowed to stop a story from loading.
    opts.withDisplay ? repo.getSceneAudio(state.session.scenarioId).catch(() => undefined) : undefined,
  ]);
  const s = state.snapshot;
  return buildVisualCatalog({
    scenario: {
      locations: s.locations,
      illustrationLinks: s.illustrationLinks,
      cast: s.cast.map((c) => ({ ...c, relationshipNotes: c.relationshipNotes ?? "" })),
    },
    characters: s.cast.map((c) => ({ id: c.characterId, name: c.name, images: images[c.characterId] ?? [] })),
    backgrounds,
    illustrations,
    display,
    audio,
  });
}
