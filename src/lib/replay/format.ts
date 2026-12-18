import { z } from "zod";
import { dialogueThemeSchema } from "@/lib/visuals/display";
import { STAGE_POSITIONS, type ResolvedStage } from "@/lib/visuals/resolve";
import type { CatalogImage } from "@/lib/visuals/catalog";
import { ENDING_KINDS, RELATIONSHIP_DIMENSIONS } from "@/lib/story/types";
import { NO_SCENE_AUDIO, resolvedSceneAudioSchema, type ResolvedSceneAudio } from "@/lib/audio/schemas";

/**
 * The saved recording of one playthrough: a structured, ordered list of
 * scenes (one per story turn), each with the exact lines that were shown and
 * the exact stage they were shown on (background, sprites with the image and
 * placement that was picked, illustration). Art is referenced by id and URL,
 * never copied.
 *
 * A recording does not depend on the scenario, the characters or the AI: it
 * is replayed as it was saved. Pure module, safe on server and client.
 *
 * Versioning: every recording carries `formatVersion`. A newer format must
 * keep reading older recordings (add an upgrade step in `parseRecording`).
 */
export const RECORDING_FORMAT_VERSION = 1;

const str = (max = 20_000) => z.string().max(max);
const nstr = (max = 20_000) => z.string().max(max).nullable().catch(null);

export const recordedImageSchema = z.object({
  id: z.string(),
  category: z.string().catch("other"),
  expression: nstr(60),
  pose: nstr(60),
  outfit: nstr(60),
  tags: z.array(z.string()).catch([]),
  isPrimary: z.boolean().catch(false),
  hasAlpha: z.boolean().catch(true),
  src: z.string(),
  thumb: z.string().catch(""),
});

const placementSchema = z.object({ scale: z.number(), x: z.number(), y: z.number(), heightPct: z.number() });
const matchSchema = z.enum(["exact", "closest", "neutral", "portrait", "any", "none"]).catch("any");

export const recordedStageSchema = z.object({
  locationId: nstr(80),
  locationName: nstr(200),
  background: z.object({
    id: nstr(80),
    name: nstr(200),
    src: nstr(1000),
    fallback: z.enum(["none", "matched_by_name", "default_location", "gradient"]).catch("none"),
  }),
  characters: z.array(
    z.object({
      characterId: z.string(),
      name: str(200),
      position: z.enum(STAGE_POSITIONS),
      image: recordedImageSchema.nullable(),
      requested: z.object({ expression: nstr(60), pose: nstr(60), outfit: nstr(60) }).catch({ expression: null, pose: null, outfit: null }),
      match: matchSchema,
      placement: placementSchema,
      nameColor: z.string().catch("#d6457f"),
      theme: dialogueThemeSchema.nullable().catch(null),
    }),
  ),
  illustration: z.object({ id: z.string(), name: str(200), src: z.string() }).nullable(),
});
export type RecordedStage = z.infer<typeof recordedStageSchema>;

export const recordedLineSchema = z.object({
  kind: z.enum(["narration", "dialogue", "player", "system", "thought"]),
  speakerId: nstr(80),
  speakerName: nstr(200),
  content: str(),
  expression: nstr(60),
  /** The speaker's art for this line (their expression), when they are on stage. */
  sprite: z.object({ characterId: z.string(), image: recordedImageSchema.nullable(), match: matchSchema }).nullable().catch(null),
  /** The story line this came from (newer recordings), to keep a voice choice in step with the story. */
  seq: z.number().int().optional().catch(undefined),
  /** A voice clip the creator chose for this line. Optional: older recordings have none. */
  voiceClipId: z.string().max(80).nullable().optional().catch(null),
});
export type RecordedLine = z.infer<typeof recordedLineSchema>;

const dimension = z.enum(RELATIONSHIP_DIMENSIONS);
export const recordedFrameSchema = z.object({
  turn: z.number().int().min(1),
  recordedAt: nstr(40),
  chapter: z.object({ index: z.number().int(), title: str(300) }).nullable().catch(null),
  /** The decision the player made at the start of this scene (choice or free text). Shown, never offered again. */
  player: z.object({ text: str(), wasFreeText: z.boolean(), offeredChoices: z.array(str(1000)).catch([]) }).nullable().catch(null),
  stage: recordedStageSchema,
  /** Every line of the scene in order, system lines (arrivals, departures) included. */
  lines: z.array(recordedLineSchema),
  changes: z
    .object({
      relationships: z.array(z.object({ characterId: z.string(), name: str(200), dimension, amount: z.number(), reason: str(2000) })).catch([]),
      npcRelationships: z
        .array(z.object({ fromId: z.string(), toId: z.string(), fromName: str(200), toName: str(200), dimension, amount: z.number(), reason: str(2000) }))
        .catch([]),
      event: z.object({ title: str(500), description: str(), importance: z.string() }).nullable().catch(null),
      flags: z.array(z.object({ key: str(200), value: str(2000) })).catch([]),
      movements: z.array(z.object({ characterId: z.string(), name: str(200), entered: z.boolean(), reason: str(2000) })).catch([]),
      chapterEnd: z.object({ title: str(300), summary: str() }).nullable().catch(null),
    })
    .catch({ relationships: [], npcRelationships: [], event: null, flags: [], movements: [], chapterEnd: null }),
  ending: z.object({ title: str(300), kind: z.enum(ENDING_KINDS), epilogue: str() }).nullable().catch(null),
  /**
   * The scene's music and environmental sounds, as files (added after format 1
   * shipped, so optional: older recordings have none and replay silently).
   * Music mode "keep" means the previous scene's music carries on.
   */
  audio: resolvedSceneAudioSchema.optional().catch(undefined),
});
export type RecordedFrame = z.infer<typeof recordedFrameSchema>;

export const recordingHeaderSchema = z.object({
  title: str(300),
  scenarioId: nstr(80),
  scenarioTitle: str(300).catch(""),
  protagonistName: str(200).catch("You"),
  cast: z
    .array(z.object({ characterId: z.string(), name: str(200), role: str(60).catch(""), nameColor: z.string().catch("#d6457f"), theme: dialogueThemeSchema.nullable().catch(null) }))
    .catch([]),
  theme: dialogueThemeSchema.nullable().catch(null),
  cover: nstr(1000),
});
export type RecordingHeader = z.infer<typeof recordingHeaderSchema>;

export const recordingEndingSchema = z.object({ title: str(300), kind: z.enum(ENDING_KINDS), epilogue: str(), turn: z.number().int() });
export type RecordingEnding = z.infer<typeof recordingEndingSchema>;

export const PLAYBACK_SPEEDS = [0.5, 1, 1.5, 2, 3] as const;

/** Where a replay was left, plus what was on screen there (used to check the restore). */
export const replayPositionSchema = z.object({
  turn: z.number().int().min(1),
  line: z.number().int().min(0),
  finished: z.boolean().catch(false),
  speed: z.number().min(0.25).max(4).catch(1),
  auto: z.boolean().catch(false),
  scene: z
    .object({
      locationName: nstr(200),
      backgroundId: nstr(80),
      expressions: z.record(z.string(), z.string().nullable()).catch({}),
    })
    .nullable()
    .catch(null),
  savedAt: z.string().catch(""),
});
export type ReplayPosition = z.infer<typeof replayPositionSchema>;

/** A live recording grows with an AI playthrough; a snapshot is a saved copy of a playthrough up to a point. */
export type RecordingKind = "live" | "snapshot";
export type RecordingStatus = "recording" | "completed";

/** A recording as stored: header and frames are raw JSON, checked by `parseRecording`. */
export type StoredRecording = {
  id: string;
  sessionId: string | null;
  scenarioId: string | null;
  kind: RecordingKind;
  status: RecordingStatus;
  formatVersion: number;
  title: string;
  header: unknown;
  ending: unknown;
  turnCount: number;
  durationSeconds: number | null;
  position: unknown;
  startedAt: string;
  completedAt: string | null;
  frames: { turn: number; frame: unknown }[];
};
export type RecordingSummary = Omit<StoredRecording, "frames">;

export type NewRecording = {
  sessionId: string | null;
  scenarioId: string | null;
  kind: RecordingKind;
  status: RecordingStatus;
  title: string;
  header: RecordingHeader;
  ending: RecordingEnding | null;
  turnCount: number;
  durationSeconds: number | null;
  startedAt: string;
  completedAt: string | null;
};
export type RecordingPatch = Partial<Pick<NewRecording, "status" | "title" | "header" | "ending" | "turnCount" | "durationSeconds" | "completedAt">>;

export type Recording = {
  id: string;
  kind: RecordingKind;
  status: RecordingStatus;
  title: string;
  header: RecordingHeader;
  ending: RecordingEnding | null;
  turnCount: number;
  durationSeconds: number | null;
  completedAt: string | null;
  position: ReplayPosition | null;
  frames: RecordedFrame[];
};

export class RecordingUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordingUnreadableError";
  }
}

/**
 * Checks a stored recording. Unreadable scenes are reported, never filled in:
 * a replay shows exactly what was saved or says what is missing.
 */
export function parseRecording(stored: StoredRecording): { recording: Recording; problems: string[] } {
  if (!Number.isInteger(stored.formatVersion) || stored.formatVersion < 1) throw new RecordingUnreadableError("This recording has no format version, so it can't be read.");
  if (stored.formatVersion > RECORDING_FORMAT_VERSION) {
    throw new RecordingUnreadableError("This recording was saved by a newer version of Animeverse. Update the app to replay it.");
  }
  const header = recordingHeaderSchema.safeParse(stored.header);
  if (!header.success) throw new RecordingUnreadableError("This recording's title page is damaged, so it can't be replayed.");
  const problems: string[] = [];
  const frames: RecordedFrame[] = [];
  for (const f of [...stored.frames].sort((a, b) => a.turn - b.turn)) {
    const parsed = recordedFrameSchema.safeParse(f.frame);
    if (parsed.success && parsed.data.turn === f.turn) frames.push(parsed.data);
    else problems.push(`Scene ${f.turn} is damaged and was skipped.`);
  }
  if (!frames.length) throw new RecordingUnreadableError("This recording has no readable scenes.");
  const missing = missingTurns(frames.map((f) => f.turn), stored.turnCount || frames.at(-1)!.turn);
  if (missing.length) problems.push(`${missing.length === 1 ? "Scene" : "Scenes"} ${formatRanges(missing)} ${missing.length === 1 ? "is" : "are"} missing from this recording.`);
  const ending = stored.ending ? recordingEndingSchema.safeParse(stored.ending) : null;
  if (ending && !ending.success) problems.push("The ending's text is damaged and isn't shown.");
  const position = stored.position ? replayPositionSchema.safeParse(stored.position) : null;
  return {
    recording: {
      id: stored.id,
      kind: stored.kind,
      status: stored.status,
      title: stored.title,
      header: header.data,
      ending: ending?.success ? ending.data : null,
      turnCount: stored.turnCount,
      durationSeconds: stored.durationSeconds,
      completedAt: stored.completedAt,
      position: position?.success ? position.data : null,
      frames,
    },
    problems,
  };
}

export function missingTurns(turns: number[], upTo: number): number[] {
  const have = new Set(turns);
  const out: number[] = [];
  for (let t = 1; t <= upTo; t++) if (!have.has(t)) out.push(t);
  return out;
}

function formatRanges(ns: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < ns.length; i++) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    parts.push(i === j ? `${ns[i]}` : `${ns[i]}–${ns[j]}`);
    i = j;
  }
  return parts.join(", ");
}

/** The stage for one line: the scene's saved stage, with the speaker's saved art for that line. */
export function stageForLine(frame: RecordedFrame, line: RecordedLine | undefined): ResolvedStage {
  const s = frame.stage;
  const sprite = line?.sprite;
  return {
    ...s,
    characters: s.characters.map((c) =>
      sprite && c.characterId === sprite.characterId ? { ...c, image: sprite.image as CatalogImage | null, match: sprite.match } : { ...c, image: c.image as CatalogImage | null },
    ),
    warnings: [],
  } as ResolvedStage;
}

/** Strips a resolved stage down to what a recording keeps. */
export function toRecordedStage(stage: ResolvedStage): RecordedStage {
  const { warnings: _w, ...rest } = stage;
  void _w;
  return structuredClone(rest) as RecordedStage;
}

/** Every asset a recording refers to, for checking that the files still exist. */
export function recordingAssetIds(frames: RecordedFrame[]) {
  const images = new Set<string>();
  const backgrounds = new Set<string>();
  const illustrations = new Set<string>();
  for (const f of frames) {
    if (f.stage.background.id) backgrounds.add(f.stage.background.id);
    if (f.stage.illustration) illustrations.add(f.stage.illustration.id);
    for (const c of f.stage.characters) if (c.image) images.add(c.image.id);
    for (const l of f.lines) if (l.sprite?.image) images.add(l.sprite.image.id);
  }
  return { images, backgrounds, illustrations };
}

/** Play time: the gaps between scenes, each capped so a break away from the screen doesn't count. */
export function playDurationSeconds(recordedAt: (string | null)[]): number | null {
  const times = recordedAt.map((t) => (t ? Date.parse(t) : NaN)).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  if (times.length < 2) return null;
  const CAP = 10 * 60 * 1000;
  let ms = 60 * 1000; // reading the first scene
  for (let i = 1; i < times.length; i++) ms += Math.min(CAP, times[i] - times[i - 1]);
  return Math.round(ms / 1000);
}

/**
 * What a replay should sound like at scene `index`: that scene's sounds, with
 * "keep" turned into the music of the latest earlier scene that chose some
 * (so skipping ahead or continuing part-way plays the right music).
 */
export function frameAudio(frames: RecordedFrame[], index: number): ResolvedSceneAudio {
  const own = frames[index]?.audio ?? NO_SCENE_AUDIO;
  if (own.music.mode !== "keep") return own;
  for (let i = index - 1; i >= 0; i--) {
    const m = frames[i]?.audio?.music;
    if (m && m.mode !== "keep") return { ...own, music: m };
  }
  return own;
}
