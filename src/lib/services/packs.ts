import "server-only";
import { EMPTY_LOCATION_AUDIO } from "@/lib/audio/schemas";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import { scenarioInputSchema, type AssetPack, type Character } from "@/lib/data/schemas";

export type ApplyPackResult = { characters: number; locations: number; illustrations: number; skipped: string[] };

const MAX_CAST = 12;
const MAX_LOCATIONS = 30;
const MAX_LINKS = 40;

/**
 * Adds a pack's contents to a scenario:
 *  - characters join the cast (with their default relationship),
 *  - each background becomes a location showing it,
 *  - each illustration gets a trigger (condition from its description).
 * Things already in the scenario are left alone, so applying twice is safe.
 */
export async function applyPackToScenario(repo: DataRepository, packId: string, scenarioId: string): Promise<ApplyPackResult> {
  const [pack, scenario] = await Promise.all([repo.getAssetPack(packId), repo.getScenario(scenarioId)]);
  if (!pack) throw new NotFoundError("Pack");
  if (!scenario) throw new NotFoundError("Scenario");
  const [backgrounds, illustrations] = await Promise.all([repo.listLibraryAssets("background"), repo.listLibraryAssets("illustration")]);
  const bgById = new Map(backgrounds.map((b) => [b.id, b]));
  const illById = new Map(illustrations.map((i) => [i.id, i]));
  const result: ApplyPackResult = { characters: 0, locations: 0, illustrations: 0, skipped: [] };

  const cast = [...scenario.cast];
  for (const item of pack.items.filter((i) => i.kind === "character")) {
    if (cast.some((m) => m.characterId === item.id)) continue;
    const c: Character | null = await repo.getCharacter(item.id);
    if (!c) continue;
    if (cast.length >= MAX_CAST) {
      result.skipped.push(`${c.name} (the cast is full)`);
      continue;
    }
    cast.push({ characterId: c.id, role: "supporting", relationshipToProtagonist: c.defaultRelationship.type, relationshipNotes: "", presentAtStart: true });
    result.characters++;
  }

  const locations = [...scenario.locations];
  for (const item of pack.items.filter((i) => i.kind === "background")) {
    const bg = bgById.get(item.id);
    if (!bg || locations.some((l) => l.backgroundId === bg.id)) continue;
    if (locations.length >= MAX_LOCATIONS) {
      result.skipped.push(`${bg.name} (too many locations)`);
      continue;
    }
    locations.push({ id: crypto.randomUUID(), name: bg.name, description: bg.description, backgroundId: bg.id, isDefault: locations.length === 0, characterDisplay: {}, audio: EMPTY_LOCATION_AUDIO });
    result.locations++;
  }

  const castIds = new Set(cast.map((m) => m.characterId));
  const links = [...scenario.illustrationLinks];
  for (const item of pack.items.filter((i) => i.kind === "illustration")) {
    const ill = illById.get(item.id);
    if (!ill || links.some((l) => l.illustrationId === ill.id)) continue;
    if (links.length >= MAX_LINKS) {
      result.skipped.push(`${ill.name} (too many illustrations)`);
      continue;
    }
    links.push({
      illustrationId: ill.id,
      trigger: "story_event",
      condition: (ill.description || `The moment shown in "${ill.name}"`).slice(0, 1000),
      characterIds: ill.characterIds.filter((id) => castIds.has(id)).slice(0, 6),
      chapter: null,
      locationId: null,
      playOnce: true,
    });
    result.illustrations++;
  }

  if (result.characters + result.locations + result.illustrations > 0) {
    await repo.saveScenario(scenario.id, scenarioInputSchema.parse({ ...scenario, cast, locations, illustrationLinks: links }));
  }
  return result;
}

/** Item counts by kind, for cards. */
export function packCounts(pack: AssetPack) {
  return {
    characters: pack.items.filter((i) => i.kind === "character").length,
    backgrounds: pack.items.filter((i) => i.kind === "background").length,
    illustrations: pack.items.filter((i) => i.kind === "illustration").length,
  };
}
