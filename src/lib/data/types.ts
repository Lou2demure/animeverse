import type { EndingKind } from "@/lib/story/types";
import { z } from "zod";
import { audioSettingsSchema, DEFAULT_AUDIO_SETTINGS } from "@/lib/audio/schemas";

/** Player-facing preferences, stored in profiles.settings (jsonb). */
export const userSettingsSchema = z.object({
  theme: z.enum(["dark", "light", "system"]).default("dark"),
  /** Characters per second for the typewriter effect; 0 = instant. */
  textSpeed: z.number().int().min(0).max(200).default(45),
  /** Delay before auto-advance, in ms. */
  autoAdvanceDelayMs: z.number().int().min(500).max(10000).default(2500),
  reduceMotion: z.boolean().default(false),
  /** Relationship values are hidden by default (spec §11). */
  showRelationshipHud: z.boolean().default(false),
  dialogueFontScale: z.number().min(0.8).max(1.5).default(1),
  /**
   * Which AI describes images when the user presses "Describe with AI" (the name is
   * from when it also told stories; saved choices keep working): "default" (the server's choice), "claude" (hosted
   * Claude, paid from the player's AI credits), "byok" (Claude on the
   * player's own API key) or "local" (a free model on the player's computer).
   */
  storyteller: z.enum(["default", "claude", "byok", "local"]).default("default"),
  /** Audio preferences (volumes, toggles, mute, interface sounds). Separate from any story's audio. */
  audio: audioSettingsSchema.default(DEFAULT_AUDIO_SETTINGS),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;
export const defaultSettings: UserSettings = userSettingsSchema.parse({});

export const profileUpdateSchema = z.object({
  displayName: z.string().trim().min(1, "Name is required").max(60).optional(),
  settings: userSettingsSchema.partial().optional(),
});
export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

export type AppUser = {
  id: string;
  email: string | null;
  isDemo: boolean;
};

export type Profile = {
  id: string;
  displayName: string;
  avatarPath: string | null;
  settings: UserSettings;
  createdAt: string;
};

export type CharacterSummary = {
  id: string;
  name: string;
  tagline: string;
  occupation: string | null;
  tags: string[];
  folder: string | null;
  imageCount: number;
  /** Thumbnail (or original) of the primary image, in character-images. */
  primaryImagePath: string | null;
  updatedAt: string;
};

export type ScenarioSummary = {
  id: string;
  title: string;
  description: string;
  genres: string[];
  status: "draft" | "ready" | "archived";
  characterCount: number;
  updatedAt: string;
};

export type StorySessionSummary = {
  id: string;
  title: string;
  scenarioId: string | null;
  ending: { title: string; kind: EndingKind } | null;
  scenarioTitle: string | null;
  status: "active" | "completed" | "abandoned";
  chapterIndex: number | null;
  messageCount: number;
  lastPlayedAt: string;
};

export type LibraryCounts = {
  characters: number;
  scenarios: number;
  stories: number;
};

export function parseSettings(raw: unknown): UserSettings {
  const parsed = userSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : defaultSettings;
}
