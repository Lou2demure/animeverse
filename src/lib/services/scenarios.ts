import "server-only";
import type { CastOption } from "@/components/scenarios/scenario-sections";
import type { DataRepository } from "@/lib/data/repository";

/** Characters available for a scenario cast, with their default relationship. */
export async function getCastOptions(repo: DataRepository): Promise<CastOption[]> {
  const summaries = await repo.listCharacters({ limit: 200 });
  const full = await Promise.all(summaries.map((s) => repo.getCharacter(s.id)));
  return summaries
    .map((s, i) => ({
      id: s.id,
      name: s.name,
      occupation: s.occupation,
      primaryImagePath: s.primaryImagePath,
      defaultRelationshipType: full[i]?.defaultRelationship.type ?? "strangers",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
