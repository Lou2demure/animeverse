import type { Background, Character, CharacterImage, Illustration, Scenario } from "@/lib/data/schemas";
import { assetKeyLabel } from "@/lib/data/asset-schemas";
import { assetUrl, thumbUrl } from "./urls";

/**
 * Everything the story engine is allowed to show for one scenario: its
 * locations, the user's uploaded backgrounds, the cast's uploaded character
 * images and the illustrations linked to the scenario.
 *
 * The AI only ever sees short refs from this catalog (L1, B2, C1, I3); the
 * resolver maps them back and rejects anything that isn't listed. Pure
 * module, safe on server and client.
 */
export type CatalogImage = {
  id: string;
  category: CharacterImage["category"];
  expression: string | null;
  pose: string | null;
  outfit: string | null;
  tags: string[];
  isPrimary: boolean;
  hasAlpha: boolean;
  src: string;
  thumb: string;
};

export type VisualCatalog = {
  locations: { ref: string; id: string; name: string; description: string; backgroundId: string | null; isDefault: boolean }[];
  backgrounds: { ref: string; id: string; name: string; category: string; tags: string[]; timeOfDay: string; src: string; thumb: string }[];
  characters: { ref: string; id: string; name: string; presentAtStart: boolean; images: CatalogImage[] }[];
  illustrations: {
    ref: string;
    id: string;
    name: string;
    description: string;
    trigger: string;
    condition: string;
    characterIds: string[];
    chapter: number | null;
    locationId: string | null;
    playOnce: boolean;
    src: string;
    thumb: string;
  }[];
};

export const EMPTY_CATALOG: VisualCatalog = { locations: [], backgrounds: [], characters: [], illustrations: [] };

export function buildVisualCatalog(input: {
  scenario: Pick<Scenario, "locations" | "illustrationLinks" | "cast">;
  characters: Pick<Character, "id" | "name" | "images">[];
  backgrounds: Background[];
  illustrations: Illustration[];
}): VisualCatalog {
  const { scenario } = input;
  const charById = new Map(input.characters.map((c) => [c.id, c]));
  const illById = new Map(input.illustrations.map((i) => [i.id, i]));

  return {
    locations: scenario.locations.map((l, i) => ({
      ref: `L${i + 1}`,
      id: l.id,
      name: l.name,
      description: l.description,
      backgroundId: l.backgroundId,
      isDefault: l.isDefault,
    })),
    backgrounds: input.backgrounds.map((b, i) => ({
      ref: `B${i + 1}`,
      id: b.id,
      name: b.name,
      category: b.category,
      tags: b.tags,
      timeOfDay: b.timeOfDay,
      src: assetUrl("scene-assets", b.storagePath)!,
      thumb: thumbUrl("scene-assets", b),
    })),
    characters: scenario.cast
      .map((m) => ({ member: m, character: charById.get(m.characterId) }))
      .filter((x): x is { member: (typeof scenario.cast)[number]; character: NonNullable<typeof x.character> } => !!x.character)
      .map(({ member, character }, i) => ({
        ref: `C${i + 1}`,
        id: character.id,
        name: character.name,
        presentAtStart: member.presentAtStart,
        images: character.images
          .filter((img) => img.category !== "reference_sheet")
          .map((img) => ({
            id: img.id,
            category: img.category,
            expression: img.expression,
            pose: img.pose,
            outfit: img.outfit,
            tags: img.tags,
            isPrimary: img.isPrimary,
            hasAlpha: img.hasAlpha,
            src: assetUrl("character-images", img.storagePath)!,
            thumb: thumbUrl("character-images", img),
          })),
      })),
    illustrations: scenario.illustrationLinks
      .map((link) => ({ link, ill: illById.get(link.illustrationId) }))
      .filter((x): x is { link: (typeof scenario.illustrationLinks)[number]; ill: Illustration } => !!x.ill)
      .map(({ link, ill }, i) => ({
        ref: `I${i + 1}`,
        id: ill.id,
        name: ill.name,
        description: ill.description,
        trigger: link.trigger,
        condition: link.condition,
        characterIds: link.characterIds,
        chapter: link.chapter,
        locationId: link.locationId,
        playOnce: link.playOnce,
        src: assetUrl("scene-assets", ill.storagePath)!,
        thumb: thumbUrl("scene-assets", ill),
      })),
  };
}

/** Distinct keys a character has art for (what the AI may ask for). */
export function characterVocabulary(images: CatalogImage[]) {
  const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  const expressions = uniq(images.map((i) => i.expression));
  if (!expressions.includes("neutral") && images.some((i) => i.category === "main" && !i.expression)) expressions.unshift("neutral");
  return { expressions, poses: uniq(images.map((i) => i.pose)), outfits: uniq(images.map((i) => i.outfit)) };
}

/**
 * Text block given to the story model so it can only pick assets that exist.
 * Deterministic (same catalog → same text) so it caches well in the prompt.
 */
export function describeCatalogForPrompt(catalog: VisualCatalog): string {
  const lines: string[] = [];
  const nameOf = new Map(catalog.characters.map((c) => [c.id, c.name]));
  lines.push("LOCATIONS (set `location` to one ref):");
  if (!catalog.locations.length) lines.push("- (none defined; leave location null)");
  for (const l of catalog.locations) {
    lines.push(`- ${l.ref}: ${l.name}${l.isDefault ? " [default]" : ""}${l.description ? ` — ${l.description}` : ""}`);
  }
  lines.push("", "CHARACTERS (use the ref; ask only for listed expressions/poses/outfits):");
  for (const c of catalog.characters) {
    const v = characterVocabulary(c.images);
    const parts = [`expressions: ${v.expressions.map(assetKeyLabel).join(", ") || "none"}`];
    if (v.poses.length) parts.push(`poses: ${v.poses.map(assetKeyLabel).join(", ")}`);
    if (v.outfits.length) parts.push(`outfits: ${v.outfits.map(assetKeyLabel).join(", ")}`);
    lines.push(`- ${c.ref}: ${c.name} (${parts.join("; ")})`);
  }
  if (catalog.illustrations.length) {
    lines.push("", "CINEMATIC ILLUSTRATIONS (set `illustration` only when the condition has just happened):");
    for (const i of catalog.illustrations) {
      const who = i.characterIds.map((id) => nameOf.get(id)).filter(Boolean).join(", ");
      const extra = [i.chapter ? `chapter ${i.chapter}+` : "", who ? `with ${who}` : "", i.playOnce ? "once" : ""].filter(Boolean).join(", ");
      lines.push(`- ${i.ref}: ${i.name} — ${i.trigger.replace(/_/g, " ")}: ${i.condition}${extra ? ` (${extra})` : ""}`);
    }
  }
  return lines.join("\n");
}
