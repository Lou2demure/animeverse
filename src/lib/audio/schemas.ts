import { z } from "zod";

/**
 * Audio: the user's own music and sound effects (an audio library), the
 * sounds each scene (scenario location) plays, and the player's audio
 * preferences. Pure module, safe on server and client.
 *
 * Three separate things, never mixed up:
 *   - audio assets      the files a user uploaded (table audio_assets)
 *   - scene audio       what a scenario location plays (scenario_locations.audio)
 *   - audio settings    how loud / whether to play, per user (profiles.settings.audio)
 */

export const AUDIO_CATEGORIES = [
  { value: "music", label: "Background music", short: "Music" },
  { value: "ui", label: "Interface sound effects", short: "Interface" },
  { value: "ambience", label: "Environmental sounds", short: "Environment" },
] as const;
export type AudioCategory = (typeof AUDIO_CATEGORIES)[number]["value"];
export const AUDIO_CATEGORY_VALUES = AUDIO_CATEGORIES.map((c) => c.value) as [AudioCategory, ...AudioCategory[]];
export const audioCategoryLabel = (c: AudioCategory) => AUDIO_CATEGORIES.find((x) => x.value === c)?.label ?? c;

// ---------------------------------------------------------------------------
// Limits. The live site runs on Supabase's free plan (1 GB of storage for
// everything), so audio has its own per-user caps. See docs/AUDIO.md.
// ---------------------------------------------------------------------------
export const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
export const MAX_AUDIO_FILES = 150;
export const MAX_AUDIO_TOTAL_BYTES = 250 * 1024 * 1024;
export const MAX_AUDIO_DURATION_MS = 30 * 60 * 1000;

export const AUDIO_ACCEPT = "audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/ogg,audio/mp4,audio/x-m4a,audio/aac,.mp3,.wav,.ogg,.oga,.m4a";
export const AUDIO_FORMATS_TEXT = "MP3, WAV, OGG or M4A";

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------
const tagList = z
  .array(z.string().trim().min(1).max(40))
  .max(12)
  .default([])
  .transform((items) => [...new Set(items.map((i) => i.toLowerCase()))]);

export const audioMetaSchema = z.object({
  name: z.string().trim().min(1, "Give the sound a name").max(80),
  category: z.enum(AUDIO_CATEGORY_VALUES).default("music"),
  tags: tagList,
});
export type AudioMeta = z.infer<typeof audioMetaSchema>;

export type StoredAudioFile = {
  storagePath: string;
  contentType: string;
  byteSize: number;
  durationMs: number | null;
  contentHash: string;
};

export type AudioAsset = AudioMeta &
  StoredAudioFile & {
    id: string;
    createdAt: string;
    updatedAt: string;
  };

export function audioUrl(storagePath: string): string {
  return `/api/files/audio-assets/${storagePath}`;
}

/** Turns a file name into a readable asset name ("rainy_day-loop.mp3" → "rainy day loop"). */
export function audioNameFromFile(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 80) || "Untitled sound";
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "–:––";
  const total = Math.round(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Scene audio (per scenario location)
// ---------------------------------------------------------------------------
const volume = z.number().min(0).max(1).catch(1);

export const sceneMusicSchema = z
  .object({
    /** keep: whatever is playing continues · track: play assetId · silence: no music here. */
    mode: z.enum(["keep", "track", "silence"]).catch("keep"),
    assetId: z.uuid().nullable().catch(null),
    loop: z.boolean().catch(true),
    volume,
  })
  .catch({ mode: "keep", assetId: null, loop: true, volume: 1 });

export const sceneAmbienceSchema = z.object({
  assetId: z.uuid(),
  /** Loops for rain, wind, crowds; plays once (on arriving) for a door or a phone. */
  loop: z.boolean().catch(true),
  volume,
});

export const MAX_AMBIENCE_PER_SCENE = 6;

export const locationAudioSchema = z
  .object({
    music: sceneMusicSchema.default({ mode: "keep", assetId: null, loop: true, volume: 1 }),
    ambience: z
      .array(z.unknown())
      .catch([])
      .default([])
      .transform((items) =>
        items
          .map((i) => sceneAmbienceSchema.safeParse(i))
          .flatMap((p) => (p.success ? [p.data] : []))
          .filter((a, i, all) => all.findIndex((b) => b.assetId === a.assetId) === i)
          .slice(0, MAX_AMBIENCE_PER_SCENE),
      ),
  })
  .catch({ music: { mode: "keep", assetId: null, loop: true, volume: 1 }, ambience: [] })
  .default({ music: { mode: "keep", assetId: null, loop: true, volume: 1 }, ambience: [] });
export type LocationAudio = z.infer<typeof locationAudioSchema>;
export type SceneMusic = LocationAudio["music"];
export type SceneAmbience = LocationAudio["ambience"][number];
export const EMPTY_LOCATION_AUDIO: LocationAudio = locationAudioSchema.parse({});

/** Never throws: unreadable scene audio is "no audio" (the scene keeps whatever was playing). */
export function parseLocationAudio(raw: unknown): LocationAudio {
  const r = locationAudioSchema.safeParse(raw ?? {});
  return r.success ? r.data : EMPTY_LOCATION_AUDIO;
}

export function hasSceneAudio(a: LocationAudio): boolean {
  return a.music.mode !== "keep" || a.ambience.length > 0;
}

/** A sound ready to play: everything the player needs, with no lookup. */
export type PlayableSound = { id: string; name: string; src: string; loop: boolean; volume: number };

/** What a scene plays, resolved to files. This is also what a replay frame records. */
export const resolvedSceneAudioSchema = z.object({
  music: z
    .object({
      mode: z.enum(["keep", "track", "silence"]),
      track: z.object({ id: z.string(), name: z.string().max(200), src: z.string().max(1000), loop: z.boolean(), volume: z.number().min(0).max(1) }).nullable(),
    })
    .catch({ mode: "keep", track: null }),
  ambience: z
    .array(z.object({ id: z.string(), name: z.string().max(200), src: z.string().max(1000), loop: z.boolean(), volume: z.number().min(0).max(1) }))
    .catch([]),
});
export type ResolvedSceneAudio = z.infer<typeof resolvedSceneAudioSchema>;
export const NO_SCENE_AUDIO: ResolvedSceneAudio = { music: { mode: "keep", track: null }, ambience: [] };

/** The scene audio a story can use: per-location settings plus the files they point at. */
export type SceneAudioCatalog = {
  locations: Record<string, LocationAudio>;
  assets: Record<string, { id: string; name: string; storagePath: string }>;
};
export const EMPTY_SCENE_AUDIO_CATALOG: SceneAudioCatalog = { locations: {}, assets: {} };

/**
 * The audio for the scene at `locationId`. Sounds whose file was deleted are
 * left out (a missing track becomes "keep", so nothing breaks or goes silent
 * unexpectedly).
 */
export function resolveSceneAudio(cat: SceneAudioCatalog | null | undefined, locationId: string | null | undefined): ResolvedSceneAudio {
  if (!cat || !locationId) return NO_SCENE_AUDIO;
  const loc = cat.locations[locationId];
  if (!loc) return NO_SCENE_AUDIO;
  const play = (assetId: string, loop: boolean, vol: number): PlayableSound | null => {
    const a = cat.assets[assetId];
    return a ? { id: a.id, name: a.name, src: audioUrl(a.storagePath), loop, volume: vol } : null;
  };
  let music: ResolvedSceneAudio["music"] = { mode: "keep", track: null };
  if (loc.music.mode === "silence") music = { mode: "silence", track: null };
  else if (loc.music.mode === "track" && loc.music.assetId) {
    const track = play(loc.music.assetId, loc.music.loop, loc.music.volume);
    music = track ? { mode: "track", track } : { mode: "keep", track: null };
  }
  const ambience = loc.ambience.flatMap((a) => {
    const s = play(a.assetId, a.loop, a.volume);
    return s ? [s] : [];
  });
  return { music, ambience };
}

// ---------------------------------------------------------------------------
// Player preferences (profiles.settings.audio)
// ---------------------------------------------------------------------------
export const UI_SOUND_EVENTS = [
  { value: "click", label: "Button click" },
  { value: "navigate", label: "Menu navigation" },
  { value: "choice", label: "Dialogue choice" },
  { value: "open", label: "Open a menu" },
  { value: "close", label: "Close a menu" },
  { value: "save", label: "Save" },
  { value: "load", label: "Load" },
  { value: "confirm", label: "Confirm" },
] as const;
export type UiSoundEvent = (typeof UI_SOUND_EVENTS)[number]["value"];
export const UI_SOUND_EVENT_VALUES = UI_SOUND_EVENTS.map((e) => e.value) as [UiSoundEvent, ...UiSoundEvent[]];

export const BUILTIN_SOUND_SETS = [
  { value: "soft", label: "Soft (built in)" },
  { value: "crystal", label: "Crystal (built in)" },
] as const;
export type BuiltinSoundSet = (typeof BUILTIN_SOUND_SETS)[number]["value"];

/** What one interface event plays: a built-in sound, nothing, or one of the user's own files. */
export const uiSoundChoiceSchema = z
  .union([
    z.object({ kind: z.literal("builtin"), set: z.enum(["soft", "crystal"]) }),
    z.object({ kind: z.literal("off") }),
    z.object({ kind: z.literal("asset"), assetId: z.uuid(), name: z.string().max(80).catch(""), src: z.string().max(400).regex(/^\/api\/files\/audio-assets\//) }),
  ])
  .catch({ kind: "builtin", set: "soft" });
export type UiSoundChoice = z.infer<typeof uiSoundChoiceSchema>;

const level = (d: number) => z.number().min(0).max(1).catch(d).default(d);
const flag = (d: boolean) => z.boolean().catch(d).default(d);

export const audioSettingsSchema = z
  .object({
    master: level(0.8),
    music: level(0.7),
    sfx: level(0.6),
    ambience: level(0.7),
    musicEnabled: flag(true),
    sfxEnabled: flag(true),
    ambienceEnabled: flag(true),
    muted: flag(false),
    uiSounds: z
      .record(z.string(), z.unknown())
      .catch({})
      .default({})
      .transform((r) =>
        Object.fromEntries(
          Object.entries(r)
            .filter(([k]) => (UI_SOUND_EVENT_VALUES as string[]).includes(k))
            .map(([k, v]) => [k, uiSoundChoiceSchema.parse(v)]),
        ) as Partial<Record<UiSoundEvent, UiSoundChoice>>,
      ),
  })
  .catch({ master: 0.8, music: 0.7, sfx: 0.6, ambience: 0.7, musicEnabled: true, sfxEnabled: true, ambienceEnabled: true, muted: false, uiSounds: {} });
export type AudioSettings = z.infer<typeof audioSettingsSchema>;
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = audioSettingsSchema.parse({});

export function uiSoundFor(settings: AudioSettings, event: UiSoundEvent): UiSoundChoice {
  return settings.uiSounds[event] ?? { kind: "builtin", set: "soft" };
}

export type AudioChannel = "music" | "sfx" | "ambience";

/** Final volume for a channel (0–1), after master, the channel toggle and mute. */
export function channelVolume(s: AudioSettings, channel: AudioChannel): number {
  if (s.muted) return 0;
  const enabled = channel === "music" ? s.musicEnabled : channel === "sfx" ? s.sfxEnabled : s.ambienceEnabled;
  if (!enabled) return 0;
  return clamp01(s.master * s[channel]);
}

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
