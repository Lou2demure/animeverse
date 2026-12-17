import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import type { StoryState } from "@/lib/story/types";
import { resolveSceneAudio, type ResolvedSceneAudio, type SceneAudioCatalog } from "./schemas";

/**
 * For a scene set to "keep playing the previous music": the music chosen by
 * the latest earlier scene of this story (null if none). This is what makes a
 * reopened or reloaded story start with the music it had, instead of silence.
 */
export async function carriedSceneMusic(repo: DataRepository, state: StoryState, audio: SceneAudioCatalog | undefined): Promise<ResolvedSceneAudio["music"] | null> {
  if (!audio || !Object.keys(audio.locations).length) return null;
  if (resolveSceneAudio(audio, state.session.locationId).music.mode !== "keep") return null;
  const stages = await repo.getTurnStages(state.session.id).catch(() => []);
  const earlier = stages.filter((s) => s.turn < state.session.turn).sort((a, b) => b.turn - a.turn);
  for (const s of earlier) {
    const m = resolveSceneAudio(audio, s.locationId).music;
    if (m.mode !== "keep") return m;
  }
  return null;
}
