/**
 * Voice emotions: the categories a character's voice clips are filed under,
 * and how a dialogue line's emotion is worked out. Pure module.
 *
 * A line's emotion comes from the expression it already has (the storyteller
 * or creator picks it, and the sprite shows it). We never invent a second
 * emotion system: the expression is mapped to a voice category. Only when
 * the line has no expression, or a neutral one, do a few text cues help
 * ("?" → questioning, "Hello" → greeting, "haha" → laughing).
 */

export const VOICE_EMOTIONS = [
  { value: "normal", label: "Normal" },
  { value: "happy", label: "Happy" },
  { value: "sad", label: "Sad" },
  { value: "angry", label: "Angry" },
  { value: "embarrassed", label: "Embarrassed" },
  { value: "surprised", label: "Surprised" },
  { value: "confused", label: "Confused" },
  { value: "excited", label: "Excited" },
  { value: "laughing", label: "Laughing" },
  { value: "crying", label: "Crying" },
  { value: "questioning", label: "Questioning" },
  { value: "greeting", label: "Greeting" },
  { value: "disappointed", label: "Disappointed" },
  { value: "shy", label: "Shy" },
  { value: "special", label: "Special reactions" },
] as const;
export type VoiceEmotion = (typeof VOICE_EMOTIONS)[number]["value"];
export const VOICE_EMOTION_VALUES = VOICE_EMOTIONS.map((e) => e.value) as [VoiceEmotion, ...VoiceEmotion[]];
export const voiceEmotionLabel = (e: VoiceEmotion) => VOICE_EMOTIONS.find((x) => x.value === e)?.label ?? e;
export const isVoiceEmotion = (v: unknown): v is VoiceEmotion => typeof v === "string" && (VOICE_EMOTION_VALUES as string[]).includes(v);

/** Expression words → voice category. Checked whole, then word by word ("smug_grin" → happy). */
const WORDS: Record<VoiceEmotion, string[]> = {
  normal: ["neutral", "default", "normal", "calm", "idle", "plain", "serious", "blank", "thinking", "thoughtful"],
  happy: ["happy", "smile", "smiling", "joy", "joyful", "glad", "cheerful", "grin", "grinning", "content", "amused", "playful", "smug", "delighted", "pleased", "warm"],
  sad: ["sad", "upset", "depressed", "lonely", "hurt", "sorrow", "melancholy", "gloomy", "worried", "anxious"],
  angry: ["angry", "mad", "furious", "annoyed", "irritated", "rage", "frustrated", "pouting", "pout", "glare", "glaring", "jealous"],
  embarrassed: ["embarrassed", "blush", "blushing", "flustered", "awkward", "sheepish"],
  surprised: ["surprised", "shocked", "shock", "startled", "amazed", "astonished", "gasp", "scared", "afraid", "fear", "frightened", "nervous"],
  confused: ["confused", "puzzled", "perplexed", "unsure", "doubtful", "bewildered"],
  excited: ["excited", "thrilled", "eager", "energetic", "hyped", "enthusiastic"],
  laughing: ["laugh", "laughing", "giggle", "giggling", "chuckle", "chuckling"],
  crying: ["cry", "crying", "tearful", "tears", "sobbing", "weeping"],
  questioning: ["questioning", "curious", "inquisitive", "skeptical", "suspicious", "wondering"],
  greeting: ["greeting", "wave", "waving", "welcoming"],
  disappointed: ["disappointed", "dejected", "sulking", "sulky", "letdown"],
  shy: ["shy", "bashful", "timid"],
  special: ["special"],
};
const EMOTION_OF = new Map<string, VoiceEmotion>();
for (const [emotion, words] of Object.entries(WORDS) as [VoiceEmotion, string[]][]) for (const w of words) EMOTION_OF.set(w, emotion);

/** The voice category for an expression key ("embarrassed", "smug_grin", "Teary eyes"…), or null if it says nothing. */
export function emotionOfExpression(expression: string | null | undefined): VoiceEmotion | null {
  if (!expression) return null;
  const key = expression.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return null;
  if (EMOTION_OF.has(key)) return EMOTION_OF.get(key)!;
  for (const token of key.split("_")) if (EMOTION_OF.has(token)) return EMOTION_OF.get(token)!;
  return null;
}

const GREETING = /^\W*(hello|hi|hey|hiya|yo|good (morning|afternoon|evening)|welcome( back)?|nice to meet you|long time no see)\b/i;
const LAUGH = /\b(a?ha(ha)+|he(he)+|fufu+|ehehe+)\b/i;

/**
 * A dialogue line's voice emotion. The expression wins; text cues only fill
 * in when the expression is missing or neutral.
 */
export function emotionForLine(line: { expression: string | null | undefined; content: string }): VoiceEmotion {
  const fromExpression = emotionOfExpression(line.expression);
  if (fromExpression && fromExpression !== "normal") return fromExpression;
  const text = line.content.trim();
  if (LAUGH.test(text)) return "laughing";
  if (GREETING.test(text)) return "greeting";
  if (/\?["'”’)\s]*$/.test(text)) return "questioning";
  return "normal";
}

/**
 * Where to look when a category has no clips, before falling back to Normal.
 * One related step at most, so the voice still fits the moment.
 */
export const VOICE_FALLBACKS: Partial<Record<VoiceEmotion, VoiceEmotion[]>> = {
  laughing: ["happy"],
  excited: ["happy"],
  happy: ["excited"],
  crying: ["sad"],
  disappointed: ["sad"],
  sad: ["disappointed"],
  shy: ["embarrassed"],
  embarrassed: ["shy"],
  questioning: ["confused"],
  confused: ["questioning"],
};

/** The categories tried for an emotion, in order, always ending with Normal. */
export function emotionSearchOrder(emotion: VoiceEmotion): VoiceEmotion[] {
  return [...new Set<VoiceEmotion>([emotion, ...(VOICE_FALLBACKS[emotion] ?? []), "normal"])];
}
