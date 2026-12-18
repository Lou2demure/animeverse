import { emotionForLine, emotionSearchOrder, type VoiceEmotion } from "./emotions";

/**
 * Picking a voice clip for a dialogue line. Pure module: the caller passes
 * the random source and the character's recent clips, so this is easy to
 * test and the same rules run everywhere (player, replay, "Test voice").
 */

/**
 * How often a line gets a voice clip. The chances live here, in one place;
 * the settings only store the level's name.
 */
export const VOICE_FREQUENCIES = [
  { value: "rarely", label: "Rarely", hint: "Now and then", chance: 0.15 },
  { value: "occasionally", label: "Occasionally", hint: "About every third line", chance: 0.4 },
  { value: "frequently", label: "Frequently", hint: "Most lines", chance: 0.75 },
  { value: "every", label: "Every line", hint: "Whenever there's a clip", chance: 1 },
] as const;
export type VoiceFrequency = (typeof VOICE_FREQUENCIES)[number]["value"];
export const VOICE_FREQUENCY_VALUES = VOICE_FREQUENCIES.map((f) => f.value) as [VoiceFrequency, ...VoiceFrequency[]];
export const DEFAULT_VOICE_FREQUENCY: VoiceFrequency = "occasionally";
export const voiceChance = (f: VoiceFrequency) => VOICE_FREQUENCIES.find((x) => x.value === f)?.chance ?? 0.4;

/** How many recent clips per character are remembered for avoiding repeats. */
export const VOICE_HISTORY = 12;

export type VoiceClip = {
  id: string;
  characterId: string;
  name: string;
  emotion: VoiceEmotion;
  src: string;
  durationMs: number | null;
};

/**
 * How many of a pool's most recent clips to skip: never the last one played,
 * and up to half the pool, so a category with several clips cycles through
 * them instead of repeating. A one-clip category repeats.
 */
export function avoidWindow(poolSize: number): number {
  if (poolSize <= 1) return 0;
  return Math.min(poolSize - 1, Math.max(1, Math.floor(poolSize / 2)));
}

/** A random clip from the first category with clips (emotion → related → Normal), avoiding recent ones. */
export function chooseVoiceClip(
  clips: VoiceClip[],
  emotion: VoiceEmotion,
  recent: string[],
  rng: () => number = Math.random,
): { clip: VoiceClip; from: VoiceEmotion } | null {
  for (const category of emotionSearchOrder(emotion)) {
    const pool = clips.filter((c) => c.emotion === category);
    if (!pool.length) continue;
    const ids = new Set(pool.map((c) => c.id));
    const recentInPool = recent.filter((id) => ids.has(id));
    const w = avoidWindow(pool.length);
    const skip = new Set(w ? recentInPool.slice(-w) : []);
    const candidates = pool.filter((c) => !skip.has(c.id));
    const from = candidates.length ? candidates : pool;
    const clip = from[Math.min(from.length - 1, Math.floor(rng() * from.length))];
    return { clip, from: category };
  }
  return null;
}

export type VoiceLine = {
  kind: string;
  speakerId: string | null;
  expression: string | null;
  content: string;
  /** A clip the creator chose for this line (wins over automatic choice). */
  voiceClipId?: string | null;
};

export type VoiceDecision = { clip: VoiceClip; reason: "manual" | "auto"; emotion: VoiceEmotion; from: VoiceEmotion } | null;

/**
 * Whether this line speaks, and with which clip.
 *   - only characters' spoken dialogue (not narration, thoughts or the player)
 *   - a manually assigned clip always plays (if it still exists)
 *   - otherwise the frequency decides, then the emotion picks the clip
 * Volume, mute and the voice on/off switch are applied by the audio engine.
 */
export function decideVoice(
  line: VoiceLine,
  clipsOf: (characterId: string) => VoiceClip[],
  opts: { frequency: VoiceFrequency; recent: (characterId: string) => string[]; rng?: () => number },
): VoiceDecision {
  if (line.kind !== "dialogue" || !line.speakerId) return null;
  const clips = clipsOf(line.speakerId);
  if (!clips.length) return null;
  const emotion = emotionForLine(line);
  if (line.voiceClipId) {
    const manual = clips.find((c) => c.id === line.voiceClipId);
    if (manual) return { clip: manual, reason: "manual", emotion, from: manual.emotion };
  }
  const rng = opts.rng ?? Math.random;
  if (rng() >= voiceChance(opts.frequency)) return null;
  const picked = chooseVoiceClip(clips, emotion, opts.recent(line.speakerId), rng);
  return picked ? { clip: picked.clip, reason: "auto", emotion, from: picked.from } : null;
}
