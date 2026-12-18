"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Mic, Play } from "lucide-react";
import { getAudioEngine } from "@/lib/audio/engine";
import { VOICE_EMOTIONS, emotionForLine, voiceEmotionLabel } from "@/lib/voice/emotions";
import { chooseVoiceClip, decideVoice, type VoiceClip, type VoiceLine } from "@/lib/voice/select";
import type { ActionResult } from "@/lib/utils/action-result";
import { useAudio } from "./use-audio";

export type VoiceLibrary = Record<string, VoiceClip[]>;

/**
 * Speaks the line on screen with the speaker's own voice clips. Give it a
 * key that identifies the line (stable across re-renders); the engine plays
 * each key at most once, stops the previous voice on a new line, and does
 * nothing for narration, thoughts, the player or characters with no clips.
 */
export function CharacterVoice({ line, lineKey, voices, silent = false }: { line: VoiceLine | undefined; lineKey: string; voices: VoiceLibrary; silent?: boolean }) {
  const latest = useRef({ line, voices, silent });
  useEffect(() => {
    latest.current = { line, voices, silent };
  });

  useEffect(() => {
    const { line: l, voices: v, silent: quiet } = latest.current;
    if (!l) return;
    const engine = getAudioEngine();
    engine.speak(
      lineKey,
      () =>
        decideVoice(l, (id) => v[id] ?? [], {
          frequency: engine.getSettings().voiceFrequency,
          recent: (id) => engine.recentVoiceClips(id),
        }),
      { silent: quiet },
    );
  }, [lineKey]);

  useEffect(() => () => getAudioEngine().resetSpeech(), []);
  return null;
}

/**
 * The creator's voice choice for the line on screen: "Automatic" or one of
 * the speaker's clips. Shown under the scene only for a character's spoken
 * line when that character has voice clips. Saving is the caller's (story
 * or replay); the choice shows at once.
 */
export function LineVoiceControl({
  line,
  clips,
  onAssign,
}: {
  line: VoiceLine & { speakerName?: string | null };
  clips: VoiceClip[];
  onAssign: (clipId: string | null) => Promise<ActionResult>;
}) {
  const { settings } = useAudio();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (line.kind !== "dialogue" || !line.speakerId || !clips.length) return null;
  const value = line.voiceClipId && clips.some((c) => c.id === line.voiceClipId) ? line.voiceClipId : "";
  const emotion = emotionForLine(line);
  const groups = VOICE_EMOTIONS.map((e) => ({ ...e, clips: clips.filter((c) => c.emotion === e.value) })).filter((g) => g.clips.length);

  const playNow = (clipId: string | null) => {
    const engine = getAudioEngine();
    const chosen = clipId ? clips.find((c) => c.id === clipId) : chooseVoiceClip(clips, emotion, engine.recentVoiceClips(line.speakerId!))?.clip;
    if (chosen) engine.sayNow(chosen);
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-ink-muted" data-testid="line-voice" data-saved={value} data-busy={pending}>
      <Mic className="h-3.5 w-3.5 text-accent" aria-hidden />
      <label htmlFor="line-voice-select">Voice for this line</label>
      <select
        id="line-voice-select"
        value={value}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value || null;
          setError(null);
          start(async () => {
            const res = await onAssign(next);
            if (!res.ok) setError(res.error);
            else if (next) playNow(next);
          });
        }}
        className="max-w-[16rem] rounded-full border border-line bg-bg-elevated/70 px-3 py-1 text-xs text-ink focus:border-accent focus:outline-none"
      >
        <option value="">Automatic ({voiceEmotionLabel(emotion).toLowerCase()})</option>
        {groups.map((g) => (
          <optgroup key={g.value} label={g.label}>
            {g.clips.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <button
        type="button"
        data-sfx="none"
        onClick={() => playNow(value || null)}
        disabled={!settings.voiceEnabled || settings.muted}
        className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 hover:border-accent hover:text-ink disabled:opacity-40"
        aria-label="Play this line's voice"
      >
        <Play className="h-3 w-3" /> Play
      </button>
      {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Saving" />}
      {error && (
        <span className="text-danger" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
