"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Play, RotateCcw, Square, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, Toggle } from "@/components/ui/field";
import { listAudioAction } from "@/lib/audio/actions";
import { getAudioEngine } from "@/lib/audio/engine";
import {
  BUILTIN_SOUND_SETS,
  DEFAULT_AUDIO_SETTINGS,
  UI_SOUND_EVENTS,
  audioUrl,
  uiSoundFor,
  type AudioAsset,
  type AudioSettings,
  type UiSoundChoice,
  type UiSoundEvent,
} from "@/lib/audio/schemas";
import { testToneUrl } from "@/lib/audio/test-tones";
import { VOICE_FREQUENCIES } from "@/lib/voice/select";
import { cn } from "@/lib/utils/cn";
import { useAudio, useAudioSettingsWriter } from "./use-audio";

type ChannelKey = "music" | "sfx" | "ambience" | "voice" | "dialogue";
const CHANNELS: { key: ChannelKey; toggle: "musicEnabled" | "sfxEnabled" | "ambienceEnabled" | "voiceEnabled" | "dialogueEnabled"; label: string; hint: string }[] = [
  { key: "music", toggle: "musicEnabled", label: "Background music", hint: "Scene music in stories and replays." },
  { key: "sfx", toggle: "sfxEnabled", label: "Sound effects", hint: "Clicks, menus, choices, saving and loading." },
  { key: "ambience", toggle: "ambienceEnabled", label: "Environmental sounds", hint: "Rain, wind, crowds and other scene sounds." },
  { key: "dialogue", toggle: "dialogueEnabled", label: "Dialogue audio", hint: "Recordings and voice clips attached to lines in a story's script." },
  { key: "voice", toggle: "voiceEnabled", label: "Character voices", hint: "Clips picked automatically when a line has no dialogue audio of its own." },
];

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * Audio settings: master, music, effects and environment volumes, on/off
 * switches, mute, interface sound choices and "restore defaults". Every
 * change applies at once and is saved to the player's profile (not to any
 * story). Used on the Settings page and in the player's Audio menu.
 */
export function AudioSettingsPanel({ compact = false }: { compact?: boolean }) {
  const { settings, previewSrc } = useAudio();
  const { update, saveState } = useAudioSettingsWriter();
  const [uiFiles, setUiFiles] = useState<AudioAsset[] | null>(null);

  useEffect(() => {
    let live = true;
    listAudioAction().then((res) => live && setUiFiles(res.ok ? res.data.filter((a) => a.category === "ui") : []));
    return () => {
      live = false;
      getAudioEngine().stopPreview();
    };
  }, []);

  const test = (key: ChannelKey) => {
    const engine = getAudioEngine();
    if (key === "sfx") return engine.playUi("confirm");
    if (key === "voice" || key === "dialogue") return engine.playPreview(testToneUrl("voice"), key);
    const url = testToneUrl(key);
    if (previewSrc === url) engine.stopPreview();
    else engine.playPreview(url, key);
  };

  const slider = (id: string, label: string, value: number, onChange: (v: number) => void, disabled = false) => (
    <div className="flex items-center gap-3">
      <label htmlFor={id} className="w-28 shrink-0 text-sm text-ink">
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        disabled={disabled}
        className="w-full accent-[var(--accent)] disabled:opacity-40"
        aria-valuetext={pct(value)}
      />
      <span className="w-10 shrink-0 text-right text-xs tabular-nums text-ink-muted">{pct(value)}</span>
    </div>
  );

  return (
    <div className="space-y-6" data-testid="audio-settings">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={settings.muted ? "primary" : "secondary"}
          size="sm"
          icon={settings.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          onClick={() => update({ muted: !settings.muted })}
          aria-pressed={settings.muted}
          data-sfx="none"
        >
          {settings.muted ? "Sound muted · Unmute" : "Mute all sound"}
        </Button>
        <span className="text-xs text-ink-faint" role="status" aria-live="polite">
          {saveState === "saving" && (
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" /> Saving…
            </span>
          )}
          {saveState === "saved" && (
            <span className="inline-flex items-center gap-1 text-success">
              <Check className="h-3 w-3" /> Saved
            </span>
          )}
          {saveState === "error" && <span className="text-danger">Couldn&rsquo;t save. Your changes still apply on this device.</span>}
        </span>
      </div>

      <div className={cn("space-y-4", settings.muted && "opacity-60")}>
        {slider("vol-master", "Master volume", settings.master, (v) => update({ master: v }))}
        {CHANNELS.map((c) => (
          <div key={c.key} className="space-y-2 rounded-xl border border-line p-3">
            <div className="flex items-start justify-between gap-3">
              <Toggle
                className="flex-1"
                label={c.label}
                description={c.hint}
                checked={settings[c.toggle]}
                onChange={(e) => update({ [c.toggle]: e.target.checked } as Partial<AudioSettings>)}
                aria-label={`${c.label} on`}
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1">{slider(`vol-${c.key}`, "Volume", settings[c.key], (v) => update({ [c.key]: v } as Partial<AudioSettings>), !settings[c.toggle])}</div>
              <Button
                size="sm"
                variant="ghost"
                icon={(c.key === "music" || c.key === "ambience") && previewSrc === testToneUrlSafe(c.key) ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                onClick={() => test(c.key)}
                aria-label={`Test ${c.label.toLowerCase()} volume`}
                data-sfx="none"
              >
                Test
              </Button>
            </div>
            {c.key === "voice" && (
              <div className="flex items-center gap-3">
                <label htmlFor="voice-frequency" className="w-28 shrink-0 text-sm text-ink">
                  How often
                </label>
                <Select
                  id="voice-frequency"
                  className="h-9 flex-1 text-sm"
                  value={settings.voiceFrequency}
                  disabled={!settings.voiceEnabled}
                  onChange={(e) => update({ voiceFrequency: e.target.value as AudioSettings["voiceFrequency"] })}
                >
                  {VOICE_FREQUENCIES.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label} · {f.hint}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        ))}
      </div>

      {!compact && (
        <div className="space-y-3">
          <div>
            <p className="text-sm text-ink">Interface sounds</p>
            <p className="text-xs text-ink-muted">
              Pick a built-in sound for each action, turn one off, or use your own from Assets → Audio (category &ldquo;Interface sound effects&rdquo;).
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {UI_SOUND_EVENTS.map((ev) => (
              <UiSoundRow key={ev.value} event={ev.value} label={ev.label} choice={uiSoundFor(settings, ev.value)} files={uiFiles} onChange={(choice) => update((s) => ({ ...s, uiSounds: { ...s.uiSounds, [ev.value]: choice } }))} />
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => update(DEFAULT_AUDIO_SETTINGS)} data-sfx="confirm">
          Restore default audio settings
        </Button>
        <p className="text-xs text-ink-faint">These are your own playback settings. They don&rsquo;t change any story&rsquo;s music.</p>
      </div>
    </div>
  );
}

function testToneUrlSafe(kind: "music" | "ambience") {
  return typeof window === "undefined" ? "" : testToneUrl(kind);
}

function UiSoundRow({
  event,
  label,
  choice,
  files,
  onChange,
}: {
  event: UiSoundEvent;
  label: string;
  choice: UiSoundChoice;
  files: AudioAsset[] | null;
  onChange: (c: UiSoundChoice) => void;
}) {
  const value = choice.kind === "builtin" ? `builtin:${choice.set}` : choice.kind === "off" ? "off" : `asset:${choice.assetId}`;
  const missing = choice.kind === "asset" && files !== null && !files.some((f) => f.id === choice.assetId);
  return (
    <div className="flex items-center gap-2 rounded-xl border border-line px-3 py-2">
      <label htmlFor={`ui-sound-${event}`} className="w-32 shrink-0 text-sm text-ink">
        {label}
      </label>
      <Select
        id={`ui-sound-${event}`}
        className="h-9 flex-1 text-sm"
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "off") return onChange({ kind: "off" });
          if (v.startsWith("builtin:")) return onChange({ kind: "builtin", set: v.slice(8) as "soft" | "crystal" });
          const f = files?.find((x) => `asset:${x.id}` === v);
          if (f) onChange({ kind: "asset", assetId: f.id, name: f.name, src: audioUrl(f.storagePath) });
        }}
      >
        {BUILTIN_SOUND_SETS.map((s) => (
          <option key={s.value} value={`builtin:${s.value}`}>
            {s.label}
          </option>
        ))}
        <option value="off">Off</option>
        {choice.kind === "asset" && (missing || files === null) && <option value={value}>{choice.name || "Your sound"}{missing ? " (deleted)" : ""}</option>}
        {(files ?? []).map((f) => (
          <option key={f.id} value={`asset:${f.id}`}>
            {f.name}
          </option>
        ))}
      </Select>
      <Button size="sm" variant="ghost" icon={<Play className="h-3.5 w-3.5" />} aria-label={`Play the ${label.toLowerCase()} sound`} onClick={() => getAudioEngine().playUi(event)} data-sfx="none" disabled={choice.kind === "off"} />
    </div>
  );
}
