import { z } from "zod";
import { locationDisplaySchema } from "@/lib/visuals/display";
import { locationAudioSchema } from "@/lib/audio/schemas";

/**
 * Visual assets. All artwork is uploaded by the user; the platform stores,
 * organises and selects it. Nothing here generates images.
 *
 *  - Character images: portraits, expressions, poses, outfits (per character).
 *  - Backgrounds: a reusable library, attached to scenario locations.
 *  - Illustrations: special cinematic art, linked to scenario triggers.
 */

const text = (max: number) => z.string().trim().max(max).default("");
const list = (maxItems = 12, maxLen = 40) =>
  z
    .array(z.string().trim().min(1).max(maxLen))
    .max(maxItems)
    .default([])
    .transform((items) => [...new Set(items.map((i) => i.toLowerCase()))]);

/** "Shy Smile!" -> "shy_smile". Used to match expressions, poses and outfits. */
export function toAssetKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
}

export function assetKeyLabel(key: string): string {
  return key.replace(/_/g, " ");
}

const assetKey = z
  .string()
  .max(60)
  .nullish()
  .transform((v) => (v ? toAssetKey(v) || null : null));

// ---------------------------------------------------------------------------
// Stored file info (shared by every kind of asset)
// ---------------------------------------------------------------------------
export type StoredImageFile = {
  storagePath: string;
  thumbnailPath: string | null;
  width: number | null;
  height: number | null;
  contentType: string | null;
  byteSize: number | null;
  hasAlpha: boolean;
};

export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES_PER_CHARACTER = 60;
export const MAX_LIBRARY_ASSETS = 300;

// ---------------------------------------------------------------------------
// Character images
// ---------------------------------------------------------------------------
export const IMAGE_CATEGORIES = [
  { value: "main", label: "Main portrait" },
  { value: "expression", label: "Expression" },
  { value: "pose", label: "Pose" },
  { value: "outfit", label: "Alternative outfit" },
  { value: "reference_sheet", label: "Reference sheet" },
  { value: "other", label: "Other" },
] as const;
export type ImageCategory = (typeof IMAGE_CATEGORIES)[number]["value"];
export const imageCategorySchema = z.enum(IMAGE_CATEGORIES.map((c) => c.value) as [ImageCategory, ...ImageCategory[]]);

export const STANDARD_EXPRESSIONS = ["neutral", "happy", "sad", "angry", "surprised", "embarrassed"] as const;
export type StandardExpression = (typeof STANDARD_EXPRESSIONS)[number];

export const imageMetaSchema = z.object({
  category: imageCategorySchema.default("main"),
  label: text(80),
  description: text(1000),
  /** e.g. "happy", or a custom key like "smug". */
  expression: assetKey,
  /** e.g. "arms_crossed". */
  pose: assetKey,
  /** e.g. "school_uniform". */
  outfit: assetKey,
  tags: list(),
  extractedDescription: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => (v ? v : null)),
});
export type ImageMeta = z.infer<typeof imageMetaSchema>;

export type CharacterImage = ImageMeta &
  StoredImageFile & {
    id: string;
    isPrimary: boolean;
    sortOrder: number;
    createdAt: string;
  };

// ---------------------------------------------------------------------------
// Backgrounds
// ---------------------------------------------------------------------------
export const BACKGROUND_CATEGORIES = [
  { value: "classroom", label: "Classroom" },
  { value: "bedroom", label: "Bedroom" },
  { value: "cafe", label: "Café" },
  { value: "street", label: "Street" },
  { value: "park", label: "Park" },
  { value: "fantasy", label: "Fantasy" },
  { value: "custom", label: "Custom" },
] as const;
export type BackgroundCategory = (typeof BACKGROUND_CATEGORIES)[number]["value"];

export const TIMES_OF_DAY = [
  { value: "any", label: "Any time" },
  { value: "day", label: "Day" },
  { value: "evening", label: "Evening" },
  { value: "night", label: "Night" },
] as const;

export const backgroundMetaSchema = z.object({
  name: z.string().trim().min(1, "Name the background").max(80),
  description: text(1000),
  category: z.enum(BACKGROUND_CATEGORIES.map((c) => c.value) as [BackgroundCategory, ...BackgroundCategory[]]).default("custom"),
  timeOfDay: z.enum(["any", "day", "evening", "night"]).default("any"),
  tags: list(),
});
export type BackgroundMeta = z.infer<typeof backgroundMetaSchema>;
export type Background = BackgroundMeta & StoredImageFile & { id: string; createdAt: string; updatedAt: string };

// ---------------------------------------------------------------------------
// Cinematic illustrations
// ---------------------------------------------------------------------------
export const illustrationMetaSchema = z.object({
  name: z.string().trim().min(1, "Name the illustration").max(80),
  description: text(1000),
  tags: list(),
  /** Characters who appear in it . */
  characterIds: z
    .array(z.uuid())
    .max(8)
    .default([])
    .transform((ids) => [...new Set(ids)]),
});
export type IllustrationMeta = z.infer<typeof illustrationMetaSchema>;
export type Illustration = IllustrationMeta & StoredImageFile & { id: string; createdAt: string; updatedAt: string };

/**
 * Objects put straight onto a scene (a pasted basketball, say) are stored as
 * illustrations with this tag. It keeps them out of the reusable library
 * until the creator saves them there. People never see or type it.
 */
export const SCENE_ONLY_TAG = "scene-only";
export const isInLibrary = (a: { tags: string[] }) => !a.tags.includes(SCENE_ONLY_TAG);
export const MAX_SCENE_OBJECTS = 2000;

export type LibraryKind = "background" | "illustration";
export type LibraryAsset<K extends LibraryKind> = K extends "background" ? Background : Illustration;
export type LibraryMeta<K extends LibraryKind> = K extends "background" ? BackgroundMeta : IllustrationMeta;
export const libraryMetaSchema = { background: backgroundMetaSchema, illustration: illustrationMetaSchema } as const;

// ---------------------------------------------------------------------------
// Scenario visuals: locations and illustration triggers
// ---------------------------------------------------------------------------
export const scenarioLocationSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Name the location").max(80),
  description: text(1000),
  backgroundId: z.uuid().nullable().default(null),
  isDefault: z.boolean().default(false),
  /** Scene-specific sprite placement, by character id (overrides the character's defaults here). */
  characterDisplay: locationDisplaySchema,
  /** Music and environmental sounds for scenes here ({} = none; whatever plays keeps playing). */
  audio: locationAudioSchema,
});
export type ScenarioLocation = z.infer<typeof scenarioLocationSchema>;

export const ILLUSTRATION_TRIGGERS = [
  { value: "story_event", label: "Story event" },
  { value: "scene", label: "Specific scene" },
  { value: "chapter_milestone", label: "Chapter milestone" },
  { value: "character_interaction", label: "Character interaction" },
  { value: "decision", label: "Important decision" },
  { value: "custom", label: "Custom condition" },
] as const;
export type IllustrationTrigger = (typeof ILLUSTRATION_TRIGGERS)[number]["value"];

export const illustrationLinkSchema = z.object({
  illustrationId: z.uuid(),
  trigger: z.enum(ILLUSTRATION_TRIGGERS.map((t) => t.value) as [IllustrationTrigger, ...IllustrationTrigger[]]).default("story_event"),
  /** The moment it is planned for, in the creator's words, e.g. "Aoi confesses on the rooftop". */
  condition: z.string().trim().min(1, "Describe the moment this illustration is for").max(1000),
  characterIds: z
    .array(z.uuid())
    .max(6)
    .default([])
    .transform((ids) => [...new Set(ids)]),
  chapter: z.number().int().min(1).max(999).nullable().default(null),
  locationId: z.uuid().nullable().default(null),
  playOnce: z.boolean().default(true),
});
export type IllustrationLink = z.infer<typeof illustrationLinkSchema>;

// ---------------------------------------------------------------------------
// Asset packs: reusable bundles of characters, backgrounds and illustrations.
// A pack only references assets; deleting an asset removes it from packs.
// ---------------------------------------------------------------------------
export const PACK_ITEM_KINDS = ["character", "background", "illustration"] as const;
export type PackItemKind = (typeof PACK_ITEM_KINDS)[number];
export const MAX_PACK_ITEMS = 200;
export const MAX_PACKS = 100;

export const packItemSchema = z.object({ kind: z.enum(PACK_ITEM_KINDS), id: z.uuid() });
export type PackItem = z.infer<typeof packItemSchema>;

export const assetPackInputSchema = z.object({
  name: z.string().trim().min(1, "Name the pack").max(80),
  description: text(1000),
  items: z
    .array(packItemSchema)
    .max(MAX_PACK_ITEMS, `A pack can hold up to ${MAX_PACK_ITEMS} items`)
    .default([])
    .transform((items) => {
      const seen = new Set<string>();
      return items.filter((i) => (seen.has(`${i.kind}:${i.id}`) ? false : (seen.add(`${i.kind}:${i.id}`), true)));
    }),
});
export type AssetPackInput = z.infer<typeof assetPackInputSchema>;
export type AssetPack = AssetPackInput & { id: string; createdAt: string; updatedAt: string };
