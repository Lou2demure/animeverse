import type { DialogueTheme } from "@/lib/visuals/display";
import type { ResolvedStage } from "@/lib/visuals/resolve";
import type { CatalogImage } from "@/lib/visuals/catalog";
import type { StoryEnding } from "@/lib/story/types";
import { NO_SCENE_AUDIO, type ResolvedSceneAudio } from "@/lib/audio/schemas";

/**
 * An old AI story, put together in memory from its saved lines so it can be
 * read (or copied to the script editor): one frame per story turn, with the
 * lines in order and the stage they were shown on. Never stored. Pure module,
 * safe on server and client.
 */
export type LegacyLine = {
  kind: "narration" | "dialogue" | "player" | "system" | "thought";
  speakerId: string | null;
  speakerName: string | null;
  content: string;
  expression: string | null;
  /** The speaker's art for this line (their expression), when they are on stage. */
  sprite: { characterId: string; image: CatalogImage | null; match: ResolvedStage["characters"][number]["match"] } | null;
  /** A voice clip the creator chose for this line. */
  voiceClipId?: string | null;
};

export type LegacyFrame = {
  turn: number;
  chapter: { index: number; title: string } | null;
  stage: ResolvedStage;
  /** Every line of the scene in order, system lines (arrivals, departures) included. */
  lines: LegacyLine[];
  /** Set when a chapter closed with this scene. */
  chapterEnd: { title: string; summary: string } | null;
  ending: Omit<StoryEnding, "turn"> | null;
  /** The scene's music and environmental sounds. Music mode "keep" means the previous scene's music carries on. */
  audio?: ResolvedSceneAudio;
};

export type LegacyHeader = {
  protagonistName: string;
  cast: { characterId: string; name: string; nameColor: string; theme: DialogueTheme | null }[];
  theme: DialogueTheme | null;
};

export type LegacyStory = {
  id: string;
  scenarioId: string | null;
  title: string;
  header: LegacyHeader;
  ending: StoryEnding | null;
  frames: LegacyFrame[];
};

/** The stage for one line: the scene's saved stage, with the speaker's art for that line. */
export function stageForLine(frame: LegacyFrame, line: LegacyLine | undefined): ResolvedStage {
  const sprite = line?.sprite;
  if (!sprite) return frame.stage;
  return {
    ...frame.stage,
    characters: frame.stage.characters.map((c) => (c.characterId === sprite.characterId ? { ...c, image: sprite.image, match: sprite.match } : c)),
  };
}

/**
 * What scene `index` should sound like: that scene's sounds, with "keep"
 * turned into the music of the latest earlier scene that chose some (so
 * skipping ahead plays the right music).
 */
export function frameAudio(frames: LegacyFrame[], index: number): ResolvedSceneAudio {
  const own = frames[index]?.audio ?? NO_SCENE_AUDIO;
  if (own.music.mode !== "keep") return own;
  for (let i = index - 1; i >= 0; i--) {
    const m = frames[i]?.audio?.music;
    if (m && m.mode !== "keep") return { ...own, music: m };
  }
  return own;
}
