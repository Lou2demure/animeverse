import { z } from "zod";
import { toAssetKey } from "@/lib/data/asset-schemas";
import type { CatalogImage, VisualCatalog } from "./catalog";
import { placeSprite, type DialogueTheme, type SpritePlacement } from "./display";

/**
 * Visual instructions (what to show, by reference or name) and the resolver
 * that turns them into concrete uploaded assets. Used for the test scene in
 * the scenario editor and to rebuild scenes of old AI stories.
 *
 * Rules:
 *  - Instructions use catalog refs (L1, C2, I1), ids or exact names. Anything
 *    that isn't in the catalog is dropped with a warning, never displayed.
 *  - Missing art falls back: closest expression/pose/outfit → neutral →
 *    main portrait → any image of that character → name plate (no image).
 *  - A missing background falls back to a background matching the location's
 *    name, then the default location's background, then a built-in gradient.
 *  - The resolver never throws; malformed instructions give a default stage.
 */

export const STAGE_POSITIONS = ["far_left", "left", "center", "right", "far_right"] as const;
export type StagePosition = (typeof STAGE_POSITIONS)[number];

export const visualInstructionSchema = z.object({
  location: z.string().max(120).nullish(),
  background: z.string().max(120).nullish(),
  characters: z
    .array(
      z.object({
        character: z.string().max(120),
        position: z.enum(STAGE_POSITIONS).nullish(),
        expression: z.string().max(60).nullish(),
        pose: z.string().max(60).nullish(),
        outfit: z.string().max(60).nullish(),
      }),
    )
    .max(8)
    .default([]),
  illustration: z.string().max(120).nullish(),
});
export type VisualInstruction = z.infer<typeof visualInstructionSchema>;

export type MatchQuality = "exact" | "closest" | "neutral" | "portrait" | "any" | "none";

export type ResolvedStage = {
  locationId: string | null;
  locationName: string | null;
  background: { id: string | null; name: string | null; src: string | null; fallback: "none" | "matched_by_name" | "default_location" | "gradient" };
  characters: {
    characterId: string;
    name: string;
    position: StagePosition;
    image: CatalogImage | null;
    requested: { expression: string | null; pose: string | null; outfit: string | null };
    match: MatchQuality;
    /** Where and how big the sprite is drawn (character default, scene override, or the story's slot). */
    placement: SpritePlacement;
    nameColor: string;
    theme: DialogueTheme | null;
    /** Higher is drawn in front, shared with the pictures (scripts only). */
    layer?: number;
  }[];
  /** Covers the whole scene. */
  illustration: { id: string; name: string; src: string } | null;
  /** Illustrations placed on the scene (scripts only). */
  pictures?: StagePicture[];
  warnings: string[];
};

/** A foreground illustration: centre and height in % of the stage. `ratio` is set only if it was stretched on purpose. */
export type StagePicture = { id: string; illustrationId: string; name: string; src: string; x: number; y: number; height: number; ratio: number | null; /** Degrees, clockwise. */ rotation?: number; behind: boolean; layer?: number };

export const MAX_ON_STAGE = 4;

// ---------------------------------------------------------------------------
// Expressions: families let "smile" find "happy", "furious" find "angry", ...
// ---------------------------------------------------------------------------
const EXPRESSION_FAMILIES: Record<string, string[]> = {
  neutral: ["neutral", "default", "normal", "calm", "idle", "plain", "serious", "blank", "thinking", "thoughtful"],
  happy: ["happy", "smile", "smiling", "joy", "joyful", "glad", "cheerful", "laugh", "laughing", "grin", "grinning", "excited", "delighted", "content", "amused", "playful", "smug"],
  sad: ["sad", "crying", "cry", "tearful", "tears", "upset", "depressed", "lonely", "hurt", "disappointed", "sorrow", "melancholy", "gloomy"],
  angry: ["angry", "mad", "furious", "annoyed", "irritated", "rage", "frustrated", "pouting", "pout", "glare", "glaring", "jealous"],
  surprised: ["surprised", "shocked", "shock", "startled", "amazed", "astonished", "gasp", "scared", "afraid", "fear", "frightened", "nervous", "worried", "confused"],
  embarrassed: ["embarrassed", "blush", "blushing", "flustered", "shy", "bashful", "awkward", "sheepish"],
};
const FAMILY_OF = new Map<string, string>();
for (const [family, words] of Object.entries(EXPRESSION_FAMILIES)) for (const w of words) FAMILY_OF.set(w, family);

function familyOf(key: string | null): string | null {
  if (!key) return null;
  if (FAMILY_OF.has(key)) return FAMILY_OF.get(key)!;
  for (const token of key.split("_")) if (FAMILY_OF.has(token)) return FAMILY_OF.get(token)!;
  return null;
}

function tokensOverlap(a: string, b: string) {
  const ta = new Set(a.split("_"));
  return b.split("_").some((t) => t.length > 2 && ta.has(t));
}

/** Expression an image shows; a main portrait without one counts as neutral. */
function imageExpression(img: CatalogImage): string | null {
  return img.expression ?? (img.category === "main" ? "neutral" : null);
}

function expressionScore(requested: string | null, img: CatalogImage): { score: number; match: MatchQuality } {
  const have = imageExpression(img);
  const want = requested ?? "neutral";
  if (have && have === want) return { score: 100, match: requested ? "exact" : "neutral" };
  const fw = familyOf(want);
  if (have && fw && familyOf(have) === fw) return { score: 75, match: "closest" };
  if (have && tokensOverlap(want, have)) return { score: 60, match: "closest" };
  if (have && (have === "neutral" || familyOf(have) === "neutral")) return { score: 40, match: "neutral" };
  if (img.category === "main" || img.isPrimary) return { score: 25, match: "portrait" };
  if (!have) return { score: 10, match: "any" };
  return { score: 5, match: "any" }; // a different, non-neutral expression: last resort
}

function variantScore(requested: string | null, have: string | null) {
  if (requested) return have === requested ? 30 : have ? 0 : 8;
  return have ? 0 : 10; // with nothing requested, prefer the default pose/outfit
}

export function pickCharacterImage(
  images: CatalogImage[],
  req: { expression: string | null; pose: string | null; outfit: string | null },
): { image: CatalogImage | null; match: MatchQuality } {
  let best: { image: CatalogImage; match: MatchQuality; score: number } | null = null;
  for (const img of images) {
    const e = expressionScore(req.expression, img);
    let score = e.score + variantScore(req.pose, img.pose) + variantScore(req.outfit, img.outfit);
    if (img.isPrimary) score += 3;
    if (img.hasAlpha) score += 1; // transparent sprites sit better on backgrounds
    if (!best || score > best.score) best = { image: img, match: e.match, score };
  }
  return best ? { image: best.image, match: best.match } : { image: null, match: "none" };
}

// ---------------------------------------------------------------------------
// Lookups by ref, id or exact (case-insensitive) name
// ---------------------------------------------------------------------------
function lookup<T extends { ref: string; id: string; name: string }>(items: T[], key: string | null | undefined): T | null {
  if (!key) return null;
  const k = key.trim();
  const lower = k.toLowerCase();
  return items.find((i) => i.ref === k.toUpperCase() || i.id === k) ?? items.find((i) => i.name.toLowerCase() === lower) ?? null;
}

export const DEFAULT_LAYOUT: Record<number, StagePosition[]> = {
  1: ["center"],
  2: ["left", "right"],
  3: ["left", "center", "right"],
  4: ["far_left", "left", "right", "far_right"],
};

export function resolveStage(
  raw: unknown,
  catalog: VisualCatalog,
  opts: { shownIllustrationIds?: string[]; currentLocationId?: string | null } = {},
): ResolvedStage {
  const warnings: string[] = [];
  const parsed = visualInstructionSchema.safeParse(raw ?? {});
  if (!parsed.success) warnings.push("Visual instructions were malformed; showing the default stage.");
  const ins: VisualInstruction = parsed.success ? parsed.data : { characters: [] };

  // ---- location & background ------------------------------------------------
  const bgById = new Map(catalog.backgrounds.map((b) => [b.id, b]));
  const defaultLocation = catalog.locations.find((l) => l.isDefault) ?? catalog.locations[0] ?? null;
  let location = lookup(catalog.locations, ins.location);
  if (ins.location && !location) warnings.push(`Unknown location "${ins.location}" ignored.`);
  if (!location && opts.currentLocationId) location = catalog.locations.find((l) => l.id === opts.currentLocationId) ?? null;
  if (!location) location = defaultLocation;

  let background: ResolvedStage["background"] = { id: null, name: null, src: null, fallback: "gradient" };
  const explicitBg = lookup(catalog.backgrounds, ins.background);
  if (ins.background && !explicitBg) warnings.push(`Unknown background "${ins.background}" ignored.`);
  const locationBg = location?.backgroundId ? bgById.get(location.backgroundId) : undefined;
  if (explicitBg) background = { id: explicitBg.id, name: explicitBg.name, src: explicitBg.src, fallback: "none" };
  else if (locationBg) background = { id: locationBg.id, name: locationBg.name, src: locationBg.src, fallback: "none" };
  else {
    const named = location ? matchBackgroundByName(location.name, catalog.backgrounds) : null;
    const dflt = defaultLocation?.backgroundId ? bgById.get(defaultLocation.backgroundId) : undefined;
    if (named) background = { id: named.id, name: named.name, src: named.src, fallback: "matched_by_name" };
    else if (dflt) background = { id: dflt.id, name: dflt.name, src: dflt.src, fallback: "default_location" };
  }

  // ---- characters ------------------------------------------------------------
  const seen = new Set<string>();
  const wanted = ins.characters
    .map((c) => {
      const ch = lookup(catalog.characters, c.character);
      if (!ch) warnings.push(`Unknown character "${c.character}" left off stage.`);
      return ch ? { ch, c } : null;
    })
    .filter((x): x is NonNullable<typeof x> => {
      if (!x || seen.has(x.ch.id)) return false;
      seen.add(x.ch.id);
      return true;
    });
  if (wanted.length > MAX_ON_STAGE) warnings.push(`Only ${MAX_ON_STAGE} characters fit on stage; extras were left off.`);
  const onStage = wanted.slice(0, MAX_ON_STAGE);

  const layout = DEFAULT_LAYOUT[onStage.length] ?? [];
  const taken = new Set<StagePosition>();
  const characters = onStage.map(({ ch, c }, i) => {
    let position = c.position ?? layout[i];
    if (!position || taken.has(position)) position = layout.find((p) => !taken.has(p)) ?? STAGE_POSITIONS.find((p) => !taken.has(p))!;
    taken.add(position);
    const requested = { expression: key(c.expression), pose: key(c.pose), outfit: key(c.outfit) };
    const { image, match } = pickCharacterImage(ch.images, requested);
    const placement = placeSprite(ch.display, location?.characterDisplay[ch.id], POSITION_X[position]);
    return { characterId: ch.id, name: ch.name, position, image, requested, match, placement, nameColor: ch.nameColor, theme: ch.display.theme };
  });

  // ---- illustration ----------------------------------------------------------
  let illustration: ResolvedStage["illustration"] = null;
  if (ins.illustration) {
    const ill = lookup(catalog.illustrations, ins.illustration);
    if (!ill) warnings.push(`Unknown illustration "${ins.illustration}" ignored.`);
    else if (ill.playOnce && opts.shownIllustrationIds?.includes(ill.id)) warnings.push(`Illustration "${ill.name}" was already shown.`);
    else illustration = { id: ill.id, name: ill.name, src: ill.src };
  }

  return { locationId: location?.id ?? null, locationName: location?.name ?? null, background, characters, illustration, warnings };
}

function key(v: string | null | undefined) {
  return v ? toAssetKey(v) || null : null;
}

function matchBackgroundByName(locationName: string, backgrounds: VisualCatalog["backgrounds"]) {
  const words = toAssetKey(locationName).split("_").filter((w) => w.length > 2);
  if (!words.length) return null;
  let best: { bg: VisualCatalog["backgrounds"][number]; score: number } | null = null;
  for (const bg of backgrounds) {
    const hay = new Set([...toAssetKey(bg.name).split("_"), ...bg.tags.map(toAssetKey), bg.category]);
    const score = words.filter((w) => hay.has(w)).length;
    if (score > 0 && (!best || score > best.score)) best = { bg, score };
  }
  return best?.bg ?? null;
}

/** Horizontal centre of each stage slot, as a percentage of stage width. */
export const POSITION_X: Record<StagePosition, number> = { far_left: 12, left: 30, center: 50, right: 70, far_right: 88 };
