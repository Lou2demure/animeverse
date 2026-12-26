import { z } from "zod";
import { characterDisplaySchema, DEFAULT_CHARACTER_DISPLAY, dialogueThemeSchema } from "@/lib/visuals/display";
import {
  illustrationLinkSchema,
  scenarioLocationSchema,
  type CharacterImage,
} from "./asset-schemas";

export * from "./asset-schemas";

/**
 * Domain schemas for authoring (Phase 2). The same schemas validate form
 * input, server actions, the demo store, and data read back from Supabase.
 */

const text = (max: number) => z.string().trim().max(max).default("");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
const list = (maxItems = 20, maxLen = 120) =>
  z
    .array(z.string().trim().min(1).max(maxLen))
    .max(maxItems)
    .default([])
    .transform((items) => [...new Set(items)]);

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------
export const RELATIONSHIP_TYPES = [
  { value: "strangers", label: "Complete strangers" },
  { value: "acquaintances", label: "Acquaintances" },
  { value: "friends", label: "Friends" },
  { value: "childhood_friends", label: "Childhood friends" },
  { value: "rivals", label: "Rivals" },
  { value: "enemies", label: "Enemies" },
  { value: "romantic_partners", label: "Romantic partners" },
  { value: "family", label: "Family" },
  { value: "colleagues", label: "Classmates / colleagues" },
  { value: "custom", label: "Custom…" },
] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number]["value"];
export const relationshipTypeSchema = z.enum(
  RELATIONSHIP_TYPES.map((r) => r.value) as [RelationshipType, ...RelationshipType[]],
);

export const personalitySchema = z.object({
  traits: list(),
  temperament: text(500),
  strengths: list(),
  weaknesses: list(),
  likes: list(),
  dislikes: list(),
  habits: list(),
  mannerisms: list(),
  fears: list(),
  motivations: list(),
  goals: list(),
  secrets: list(10, 500),
  emotionalTendencies: text(1000),
});

export const backgroundSchema = z.object({
  biography: text(4000),
  childhood: text(2000),
  lifeEvents: list(20, 300),
  existingRelationships: text(2000),
  currentCircumstances: text(2000),
  personalConflicts: text(2000),
});

export const behaviorSchema = z.object({
  speechStyle: text(1000),
  vocabulary: text(1000),
  sampleLines: list(10, 300),
  reactions: text(2000),
  towardProtagonist: text(1500),
  towardOthers: text(1500),
  affection: text(800),
  anger: text(800),
  sadness: text(800),
  jealousy: text(800),
  otherNotes: text(2000),
});

export const defaultRelationshipSchema = z.object({
  type: relationshipTypeSchema.default("strangers"),
  notes: text(1000),
});

export const visualTraitsSchema = z.object({
  summary: text(1500),
  hair: text(200),
  eyes: text(200),
  build: text(200),
  outfit: text(400),
  accessories: text(300),
  palette: text(200),
});

export const characterInputSchema = z.object({
  name: z.string().trim().min(1, "Give your character a name").max(80),
  age: optText(40),
  gender: optText(40),
  species: optText(80),
  occupation: optText(120),
  appearance: text(4000),
  identifyingDetails: text(2000),
  tagline: text(200),
  folder: optText(60),
  tags: list(12, 80),
  personality: personalitySchema.default(personalitySchema.parse({})),
  background: backgroundSchema.default(backgroundSchema.parse({})),
  behavior: behaviorSchema.default(behaviorSchema.parse({})),
  defaultRelationship: defaultRelationshipSchema.default(defaultRelationshipSchema.parse({})),
  extractedVisualTraits: visualTraitsSchema.default(visualTraitsSchema.parse({})),
  /** How the character appears in the visual novel (sprite size/position, nameplate, dialogue theme). */
  display: characterDisplaySchema.default(DEFAULT_CHARACTER_DISPLAY),
});
export type CharacterInput = z.infer<typeof characterInputSchema>;

/**
 * Written for the old AI storyteller. The character form no longer shows or
 * sends these; whatever a character already has stays stored untouched
 * (see saveCharacter in lib/services/characters.ts).
 */
const LEGACY_CHARACTER_FIELDS = { personality: true, background: true, behavior: true, defaultRelationship: true } as const;
export type LegacyCharacterFields = Pick<CharacterInput, keyof typeof LEGACY_CHARACTER_FIELDS>;

/** What the character form edits. */
export const characterFormSchema = characterInputSchema.omit(LEGACY_CHARACTER_FIELDS);
export type CharacterFormInput = z.infer<typeof characterFormSchema>;
export type Personality = z.infer<typeof personalitySchema>;
export type CharacterBackground = z.infer<typeof backgroundSchema>;
export type Behavior = z.infer<typeof behaviorSchema>;
export type VisualTraits = z.infer<typeof visualTraitsSchema>;

export type Character = CharacterInput & {
  id: string;
  images: CharacterImage[];
  createdAt: string;
  updatedAt: string;
};

// ---------------------------------------------------------------------------
// Protagonists
// ---------------------------------------------------------------------------
export const protagonistInputSchema = z.object({
  mode: z.enum(["self", "fictional"]).default("fictional"),
  name: z.string().trim().min(1, "Your protagonist needs a name").max(80),
  age: optText(40),
  pronouns: optText(40),
  appearance: text(3000),
  personality: text(2000),
  backstory: text(4000),
  skills: list(20, 80),
  abilities: list(20, 120),
  otherDetails: text(2000),
});
export type ProtagonistInput = z.infer<typeof protagonistInputSchema>;
export type Protagonist = ProtagonistInput & { id: string; createdAt: string; updatedAt: string };

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
export const GENRES = [
  "Romance",
  "Slice of Life",
  "High School",
  "Fantasy",
  "Isekai",
  "Adventure",
  "Action",
  "Mystery",
  "Psychological",
  "Thriller",
  "Horror",
  "Sci-Fi",
  "Cyberpunk",
  "Drama",
  "Comedy",
  "Supernatural",
  "Historical",
  "Sports",
  "Idol",
  "Mecha",
] as const;

export const PACING = [
  { value: "slow_burn", label: "Slow burn", hint: "Long conversations, gradual reveals" },
  { value: "balanced", label: "Balanced", hint: "A mix of character moments and plot" },
  { value: "fast", label: "Fast-paced", hint: "Frequent events and twists" },
] as const;
export type Pacing = (typeof PACING)[number]["value"];

export const castMemberSchema = z.object({
  characterId: z.uuid(),
  role: z.enum(["main", "supporting", "minor", "antagonist"]).default("supporting"),
  relationshipToProtagonist: relationshipTypeSchema.default("strangers"),
  relationshipNotes: text(1000),
  presentAtStart: z.boolean().default(true),
});
export type CastMember = z.infer<typeof castMemberSchema>;

export const npcRelationshipSchema = z
  .object({
    fromCharacterId: z.uuid(),
    toCharacterId: z.uuid(),
    label: text(80),
    description: text(1000),
  })
  .refine((r) => r.fromCharacterId !== r.toCharacterId, "A character can't have a relationship with themselves");
export type NpcRelationship = z.infer<typeof npcRelationshipSchema>;

export const worldFactSchema = z.object({
  category: z.enum(["location", "rule", "organization", "history", "lore", "item", "other"]).default("lore"),
  title: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(2000),
});
export type WorldFact = z.infer<typeof worldFactSchema>;

export const scenarioInputSchema = z
  .object({
    title: z.string().trim().min(1, "Give your scenario a title").max(120),
    description: text(1000),
    setting: text(2000),
    worldBuilding: text(6000),
    premise: text(4000),
    openingSituation: text(3000),
    initialConflict: text(2000),
    tone: text(300),
    pacing: z.enum(["slow_burn", "balanced", "fast"]).default("balanced"),
    genres: list(8, 40),
    customGenres: list(5, 40),
    builderMode: z.enum(["guided", "advanced"]).default("guided"),
    status: z.enum(["draft", "ready"]).default("draft"),
    protagonist: protagonistInputSchema.nullable().default(null),
    cast: z.array(castMemberSchema).max(12).default([]),
    npcRelationships: z.array(npcRelationshipSchema).max(60).default([]),
    worldFacts: z.array(worldFactSchema).max(50).default([]),
    locations: z.array(scenarioLocationSchema).max(30).default([]),
    illustrationLinks: z.array(illustrationLinkSchema).max(40).default([]),
    /** Default dialogue box theme for this story; null = the app default. */
    dialogueTheme: dialogueThemeSchema.nullable().default(null),
  })
  .superRefine((s, ctx) => {
    const ids = s.cast.map((c) => c.characterId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "A character is in the cast twice", path: ["cast"] });
    }
    for (const r of s.npcRelationships) {
      if (!ids.includes(r.fromCharacterId) || !ids.includes(r.toCharacterId)) {
        ctx.addIssue({ code: "custom", message: "Relationships can only link characters in the cast", path: ["npcRelationships"] });
        break;
      }
    }
    const locIds = s.locations.map((l) => l.id);
    if (new Set(locIds).size !== locIds.length) {
      ctx.addIssue({ code: "custom", message: "Two locations share an id", path: ["locations"] });
    }
    if (s.locations.filter((l) => l.isDefault).length > 1) {
      ctx.addIssue({ code: "custom", message: "Only one location can be the default", path: ["locations"] });
    }
    for (const link of s.illustrationLinks) {
      if (link.locationId && !locIds.includes(link.locationId)) {
        ctx.addIssue({ code: "custom", message: "An illustration points at a location that no longer exists", path: ["illustrationLinks"] });
        break;
      }
      if (link.characterIds.some((id) => !ids.includes(id))) {
        ctx.addIssue({ code: "custom", message: "Illustration triggers can only name characters in the cast", path: ["illustrationLinks"] });
        break;
      }
    }
    if (s.status === "ready") {
      if (!s.premise && !s.openingSituation)
        ctx.addIssue({ code: "custom", message: "Add a premise or opening situation before marking it ready", path: ["premise"] });
      if (!s.protagonist) ctx.addIssue({ code: "custom", message: "Set up a protagonist before marking it ready", path: ["protagonist"] });
      if (s.cast.length === 0) ctx.addIssue({ code: "custom", message: "Add at least one character before marking it ready", path: ["cast"] });
    }
  });
export type ScenarioInput = z.infer<typeof scenarioInputSchema>;

export type Scenario = ScenarioInput & {
  id: string;
  protagonistId: string | null;
  createdAt: string;
  updatedAt: string;
};
