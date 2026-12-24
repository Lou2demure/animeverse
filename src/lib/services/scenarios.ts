import "server-only";
import type { CastOption } from "@/components/scenarios/scenario-sections";
import type { VisualLibrary } from "@/components/scenarios/scenario-visuals";
import { isLibrarySound } from "@/lib/audio/schemas";
import type { DataRepository } from "@/lib/data/repository";
import { DEFAULT_CHARACTER_DISPLAY } from "@/lib/visuals/display";

/** Characters available for a scenario cast, with their default relationship. */
export async function getCastOptions(repo: DataRepository): Promise<CastOption[]> {
  const summaries = await repo.listCharacters({ limit: 200 });
  // TODO(perf): one query for default relationships instead of N getCharacter calls.
  const full = await Promise.all(summaries.map((s) => repo.getCharacter(s.id)));
  return summaries
    .map((s, i) => ({
      id: s.id,
      name: s.name,
      occupation: s.occupation,
      primaryImagePath: s.primaryImagePath,
      defaultRelationshipType: full[i]?.defaultRelationship.type ?? "strangers",
      display: full[i]?.display ?? DEFAULT_CHARACTER_DISPLAY,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The user's uploaded art, for the scenario builder's Visuals step. */
export async function getVisualLibrary(repo: DataRepository): Promise<VisualLibrary> {
  const [backgrounds, illustrations, characterImages, audio] = await Promise.all([
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
    repo.listAllCharacterImages(),
    // null until the audio migration is applied: the editor then says so instead of failing.
    repo.listAudioAssets().then((a) => a.filter(isLibrarySound)).catch((err) => {
      console.error("[scenarios] audio library unavailable", err);
      return null;
    }),
  ]);
  return { backgrounds, illustrations, characterImages, audio };
}
