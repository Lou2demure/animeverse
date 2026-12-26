/**
 * The emotions character voice clips were filed under. The feature was
 * removed; this only lets clips stored back then still be read.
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
export const isVoiceEmotion = (v: unknown): v is VoiceEmotion => typeof v === "string" && (VOICE_EMOTION_VALUES as string[]).includes(v);
