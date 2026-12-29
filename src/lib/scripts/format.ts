import { z } from "zod";
import { scriptSceneAudioSchema } from "@/lib/audio/schemas";
import { dialogueThemeSchema } from "@/lib/visuals/display";
import { STAGE_POSITIONS } from "@/lib/visuals/resolve";

/**
 * A story script: what the creator writes in the script editor. A story is a
 * list of scenes, a scene is a list of blocks, and a block is one thing the
 * reader sees: a character's line, narration, or the player's line. Stories
 * are linear; there are no choices or branches.
 *
 * Blocks point at the user's own characters, images and backgrounds by id.
 * Nothing is copied, so new artwork shows up everywhere it is used. A block
 * whose art was deleted still plays (see compile.ts).
 *
 * Pure module, safe on server and client. The same schemas check the editor's
 * autosave, the demo store and rows read back from Supabase.
 */
export const SCRIPT_FORMAT_VERSION = 1;

export const DEFAULT_PLAYER_NAME = "You";
export const MAX_BLOCK_TEXT = 1000;
export const MAX_SCENES = 100;
export const MAX_CAST = 200;
export const MAX_BLOCKS = 3000;
export const MAX_SCRIPTS = 300;
/** Upper limit for one saved script (the largest allowed script of plain text is about this size). */
export const MAX_SCRIPT_BYTES = 3_500_000;

export const BLOCK_TYPES = [
  { value: "dialogue", label: "Character dialogue", short: "Dialogue", hint: "A character says something" },
  { value: "narration", label: "Scene narration", short: "Narration", hint: "Describe what happens" },
  { value: "player", label: "Player dialogue", short: "Player", hint: "The reader's own line" },
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number]["value"];
export const blockTypeInfo = (t: BlockType) => BLOCK_TYPES.find((b) => b.value === t)!;

/** A place set up in the scenario (with its music and sprite placement), or any background from the library. */
export const backgroundRefSchema = z.object({ kind: z.enum(["location", "background"]), id: z.uuid() });
export type BackgroundRef = z.infer<typeof backgroundRefSchema>;

const pct = (min: number, max: number) => z.number().finite().min(min).max(max);

/**
 * Where the creator dragged a character to and how big they made them, in the
 * same stage percentages as lib/visuals/display.ts: `x` is their centre, `y`
 * how far their lower edge sits below the bottom of the scene (negative:
 * above it), `scale` their size. Wider limits than a character's own default
 * placement, because anything can be dragged anywhere.
 */
export const PLACEMENT_LIMITS = { x: { min: -50, max: 150 }, y: { min: -150, max: 150 }, scale: { min: 10, max: 400 } } as const;
export const placementSchema = z.object({
  x: pct(PLACEMENT_LIMITS.x.min, PLACEMENT_LIMITS.x.max),
  y: pct(PLACEMENT_LIMITS.y.min, PLACEMENT_LIMITS.y.max),
  scale: pct(PLACEMENT_LIMITS.scale.min, PLACEMENT_LIMITS.scale.max),
});
export type Placement = z.infer<typeof placementSchema>;
/** Placements by character id. Characters not listed stand where they always did. */
export const layoutSchema = z.record(z.uuid(), placementSchema);

/** Objects and illustrations placed on the scene, next to the characters (per scene, and per block). */
export const MAX_PICTURES = 40;
export const MAX_LAYERS = 1000;
export const PICTURE_LIMITS = { x: { min: -50, max: 150 }, y: { min: -50, max: 150 }, height: { min: 3, max: 400 }, ratio: { min: 0.05, max: 20 } } as const;
export const pictureSchema = z.object({
  id: z.uuid(),
  /** One of the user's illustrations or, with `characterId`, one of that character's images. */
  illustrationId: z.uuid(),
  /** Set for a copy of a character: a still of them that doesn't speak or change with their lines. */
  characterId: z.uuid().optional(),
  /** Its centre, in % of the scene's width and height. */
  x: pct(PICTURE_LIMITS.x.min, PICTURE_LIMITS.x.max),
  y: pct(PICTURE_LIMITS.y.min, PICTURE_LIMITS.y.max),
  /** In % of the scene's height. The width follows from the artwork's own proportions. */
  height: pct(PICTURE_LIMITS.height.min, PICTURE_LIMITS.height.max),
  /** Width ÷ height, only when the creator chose to stretch it. */
  ratio: pct(PICTURE_LIMITS.ratio.min, PICTURE_LIMITS.ratio.max).optional(),
  /** Turned clockwise around its centre, in degrees. Left out: upright. */
  rotation: pct(-180, 180).optional(),
  /** Starts out behind the characters instead of in front of them (until the scene has its own `layers`). */
  behind: z.boolean().optional(),
  /** On a block: stays until the scene ends. Left out: shown with that block only. */
  stays: z.boolean().optional(),
});
export type Picture = z.infer<typeof pictureSchema>;

export const onScreenSchema = z.object({
  characterId: z.uuid(),
  /** Left out: the character's default image. */
  imageId: z.uuid().optional(),
  /** A fixed slot, from before characters could be dragged. Left out: placed automatically. */
  position: z.enum(STAGE_POSITIONS).optional(),
});
export type OnScreenCharacter = z.infer<typeof onScreenSchema>;

/**
 * Audio the creator uploaded for one block (any type). "recording" is the
 * whole line spoken; "clip" is a short sound to go with it (a laugh, a gasp,
 * a sigh).
 */
export const BLOCK_AUDIO_KINDS = [
  { value: "recording", label: "Full dialogue recording", short: "Recording", hint: "The whole line, spoken. Auto-play waits for it to finish." },
  { value: "clip", label: "Short voice clip", short: "Voice clip", hint: "A laugh, gasp, sigh or short reaction that plays with the text." },
] as const;
export type BlockAudioKind = (typeof BLOCK_AUDIO_KINDS)[number]["value"];
export const blockAudioSchema = z.object({ assetId: z.uuid(), kind: z.enum(["recording", "clip"]) });
export type BlockAudio = z.infer<typeof blockAudioSchema>;

export const scriptBlockSchema = z.object({
  id: z.uuid(),
  type: z.enum(["dialogue", "narration", "player"]),
  text: z.string().max(MAX_BLOCK_TEXT, `A block can hold up to ${MAX_BLOCK_TEXT} characters`),
  /** Dialogue only: who is speaking. Left out while the creator hasn't chosen yet. */
  characterId: z.uuid().optional(),
  /** Dialogue only: the name an imported script gave, while no character was chosen for it. */
  speakerHint: z.string().trim().max(80).optional(),
  /** Dialogue only: the speaker's expression or pose. Left out: their default image. */
  imageId: z.uuid().optional(),
  /** Changes the background from this block on. */
  background: backgroundRefSchema.optional(),
  /** Sets exactly who is on screen from this block on. Left out: speakers join as they speak. */
  onScreen: z.array(onScreenSchema).max(4).optional(),
  /** Characters taken off the screen from this block on, even if they speak, until the scene ends or `onScreen` brings them back. */
  leaves: z.array(z.uuid()).max(50).optional(),
  /** Moves or resizes characters from this block on, until the scene ends or a later block moves them again. */
  layout: layoutSchema.optional(),
  /** Shows a full-screen illustration with this block. */
  illustrationId: z.uuid().optional(),
  /** Illustrations placed on the scene with this block. */
  pictures: z.array(pictureSchema).max(MAX_PICTURES).optional(),
  /** Not used any more (character voice clips were removed). Still read, so older scripts keep what they stored. */
  voiceClipId: z.uuid().optional(),
  /** An uploaded recording or voice clip for this block. Left out: no audio of its own. */
  audio: blockAudioSchema.optional(),
});
export type ScriptBlock = z.infer<typeof scriptBlockSchema>;

export const scriptSceneSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().max(80),
  /** Where the scene starts. Left out: carries on from the previous scene. */
  background: backgroundRefSchema.optional(),
  /**
   * Music and environmental sounds from this scene on. Left out: the place the
   * scene is set in decides (older stories), or whatever plays carries on.
   */
  audio: scriptSceneAudioSchema.optional(),
  /** Where characters stand in this scene and how big they are. Every scene has its own. */
  layout: layoutSchema.optional(),
  /**
   * What is drawn in front of what in this scene: ids of characters and placed
   * illustrations, back to front. Left out: illustrations in front of the
   * characters, and whoever speaks in front of the others.
   */
  layers: z.array(z.uuid()).max(MAX_LAYERS).optional(),
  /** Illustrations on the scene from its first block to its last. */
  pictures: z.array(pictureSchema).max(MAX_PICTURES).optional(),
  blocks: z.array(scriptBlockSchema),
});
export type ScriptScene = z.infer<typeof scriptSceneSchema>;

export const scriptContentSchema = z
  .object({
    scenes: z.array(scriptSceneSchema).min(1, "A story needs at least one scene").max(MAX_SCENES, `A story can have up to ${MAX_SCENES} scenes`),
    /** Names of the characters used, so a line keeps its name if the character is deleted later. */
    names: z.record(z.uuid(), z.string().max(80)).default({}),
    /** The characters chosen for this story, offered as speakers. Left out: the cast of the scenario an older story was written in. */
    cast: z.array(z.uuid()).max(MAX_CAST).optional(),
    /** The look of the story's dialogue box. Left out: the app's own look (or that of an older story's scenario). */
    theme: dialogueThemeSchema.optional(),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    let blocks = 0;
    for (const s of c.scenes) {
      if (seen.has(s.id)) ctx.addIssue({ code: "custom", message: "Two scenes share an id", path: ["scenes"] });
      seen.add(s.id);
      for (const b of s.blocks) {
        blocks++;
        if (seen.has(b.id)) ctx.addIssue({ code: "custom", message: "Two blocks share an id", path: ["scenes"] });
        seen.add(b.id);
      }
    }
    if (blocks > MAX_BLOCKS) ctx.addIssue({ code: "custom", message: `A story can have up to ${MAX_BLOCKS} blocks`, path: ["scenes"] });
  });
export type ScriptContent = z.infer<typeof scriptContentSchema>;

export const scriptInputSchema = z.object({
  title: z.string().trim().max(120).transform((t) => t || "Untitled story"),
  description: z.string().trim().max(1000).default(""),
  playerName: z.string().trim().max(40).transform((n) => n || DEFAULT_PLAYER_NAME),
  content: scriptContentSchema,
});
export type ScriptInput = z.infer<typeof scriptInputSchema>;

/** Where the reader stopped. */
export const scriptPositionSchema = z.object({ blockId: z.uuid(), finished: z.boolean().catch(false) });
export type ScriptPosition = z.infer<typeof scriptPositionSchema>;

/** A script as stored; `content` is raw JSON, checked by parseScript. */
export type StoredScript = {
  id: string;
  scenarioId: string | null;
  title: string;
  description: string;
  playerName: string;
  formatVersion: number;
  content: unknown;
  /** Goes up by one with every save, so two open editors can't silently overwrite each other. */
  revision: number;
  /** The editor window that saved last. */
  editorId: string | null;
  position: unknown;
  /** The custom thumbnail (bucket scene-assets). Null: the placeholder is shown. */
  thumbnailPath: string | null;
  createdAt: string;
  updatedAt: string;
  lastPlayedAt: string | null;
};

export type ScriptSummary = {
  id: string;
  title: string;
  description: string;
  scenarioId: string | null;
  scenarioTitle: string | null;
  sceneCount: number;
  blockCount: number;
  position: ScriptPosition | null;
  thumbnailPath: string | null;
  updatedAt: string;
  lastPlayedAt: string | null;
};

export type Script = Omit<StoredScript, "content" | "position"> & { content: ScriptContent; position: ScriptPosition | null };

export type SaveScriptResult = { ok: true; revision: number; updatedAt: string } | { ok: false; revision: number; sameEditor: boolean };

export class ScriptUnreadableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScriptUnreadableError";
  }
}

/** Checks a stored script. A script that can't be read is reported, never emptied or repaired silently. */
export function parseScript(stored: StoredScript): Script {
  if (stored.formatVersion > SCRIPT_FORMAT_VERSION) throw new ScriptUnreadableError("This story was saved by a newer version of Animeverse. Reload the page and try again.");
  const content = scriptContentSchema.safeParse(stored.content);
  if (!content.success) throw new ScriptUnreadableError("This story's script couldn't be read. Nothing was changed or deleted.");
  return { ...stored, content: content.data, position: parsePosition(stored.position) };
}

export function parsePosition(raw: unknown): ScriptPosition | null {
  const p = scriptPositionSchema.safeParse(raw);
  return p.success ? p.data : null;
}

export function countBlocks(content: Pick<ScriptContent, "scenes">): number {
  return content.scenes.reduce((n, s) => n + s.blocks.length, 0);
}

// ---------------------------------------------------------------------------
// Making and changing scripts (pure; the editor's reducer uses these)
// ---------------------------------------------------------------------------
const newId = () => crypto.randomUUID();

export const PICTURE_START = { x: 50, y: 40, height: 50 };

export function newPicture(illustrationId: string): Picture {
  return { id: newId(), illustrationId, ...PICTURE_START };
}

export function newBlock(type: BlockType, characterId?: string): ScriptBlock {
  return { id: newId(), type, text: "", ...(type === "dialogue" && characterId ? { characterId } : {}) };
}

export function newScene(name: string, blocks: ScriptBlock[] = []): ScriptScene {
  return { id: newId(), name, blocks };
}

export function emptyScript(cast?: string[]): ScriptContent {
  return { scenes: [newScene("Scene 1")], names: {}, ...(cast ? { cast } : {}) };
}

const copyPictures = (list: Picture[], ids = new Map<string, string>()) =>
  list.map((p) => {
    const id = newId();
    ids.set(p.id, id);
    return { ...p, id };
  });

/** A copy to put in the same scene. Illustrations that stay are on that scene already, so they aren't doubled. */
export function copyBlock(b: ScriptBlock): ScriptBlock {
  const { pictures, ...rest } = structuredClone(b);
  const own = pictures?.filter((p) => !p.stays) ?? [];
  return { ...rest, id: newId(), ...(own.length ? { pictures: copyPictures(own) } : {}) };
}

export function copyScene(s: ScriptScene): ScriptScene {
  const copy = structuredClone(s);
  const ids = new Map<string, string>();
  const pictures = copy.pictures && copyPictures(copy.pictures, ids);
  const blocks = copy.blocks.map((b) => ({ ...b, id: newId(), ...(b.pictures ? { pictures: copyPictures(b.pictures, ids) } : {}) }));
  return {
    ...copy,
    id: newId(),
    name: `${s.name} (copy)`.slice(0, 80),
    ...(pictures ? { pictures } : {}),
    ...(copy.layers ? { layers: copy.layers.map((id) => ids.get(id) ?? id) } : {}),
    blocks,
  };
}

/** Changes a block's type, dropping what the new type doesn't use. */
export function withType(b: ScriptBlock, type: BlockType, characterId?: string): ScriptBlock {
  if (b.type === type) return b;
  const { characterId: _c, speakerHint: _h, imageId: _i, voiceClipId: _v, ...rest } = b;
  void [_c, _h, _i, _v];
  return { ...rest, type, ...(type === "dialogue" && characterId ? { characterId } : {}) };
}

/** Changes the speaker. The old speaker's image and voice clip never carry over to another character. */
export function withSpeaker(b: ScriptBlock, characterId: string): ScriptBlock {
  if (b.characterId === characterId) return b;
  const { imageId: _i, voiceClipId: _v, speakerHint: _h, ...rest } = b;
  void [_i, _v, _h];
  return { ...rest, type: "dialogue", characterId };
}

/** Every character a script uses, in order of appearance. */
export function charactersInScript(content: ScriptContent): string[] {
  const ids = new Set<string>();
  const copies = (list: Picture[] | undefined) => list?.forEach((p) => p.characterId && ids.add(p.characterId));
  for (const s of content.scenes) {
    copies(s.pictures);
    for (const b of s.blocks) {
      if (b.type === "dialogue" && b.characterId) ids.add(b.characterId);
      for (const c of b.onScreen ?? []) ids.add(c.characterId);
      copies(b.pictures);
    }
  }
  return [...ids];
}

/** Every illustration and scene object a script shows (not the still copies of characters). */
export function illustrationsInScript(content: Pick<ScriptContent, "scenes">): Set<string> {
  const ids = new Set<string>();
  const add = (list: Picture[] | undefined) => list?.forEach((p) => !p.characterId && ids.add(p.illustrationId));
  for (const s of content.scenes) {
    add(s.pictures);
    for (const b of s.blocks) {
      add(b.pictures);
      if (b.illustrationId) ids.add(b.illustrationId);
    }
  }
  return ids;
}

/** Refreshes the saved names: current names for characters that exist, the last known name for deleted ones. */
export function withNames(content: ScriptContent, current: Iterable<{ id: string; name: string }>): ScriptContent {
  const now = new Map([...current].map((c) => [c.id, c.name]));
  const names: Record<string, string> = {};
  for (const id of charactersInScript(content)) {
    const n = now.get(id) ?? content.names[id];
    if (n) names[id] = n;
  }
  return { ...content, names };
}

/** Every uploaded dialogue audio file a script uses. */
export function dialogueAudioInScript(content: Pick<ScriptContent, "scenes">): string[] {
  const ids = new Set<string>();
  for (const s of content.scenes) for (const b of s.blocks) if (b.audio) ids.add(b.audio.assetId);
  return [...ids];
}
