"use client";

import { useState } from "react";
import { Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { uploadAudioFile } from "@/lib/audio/client-upload";
import {
  MAX_AMBIENCE_PER_SCENE,
  audioCategoryLabel,
  formatDuration,
  type AudioAsset,
  type AudioCategory,
  type LocationAudio,
  type SceneMusic,
} from "@/lib/audio/schemas";
import { PreviewButton, pickAudioFiles } from "./audio-library";

/**
 * A sound picker: choose from the audio library (by category), preview it,
 * or upload a new file right here. New uploads are added to the library.
 */
export function AudioPicker({
  label,
  category,
  library,
  value,
  onChange,
  onUploaded,
  emptyLabel = "Choose a sound…",
}: {
  label: string;
  category: AudioCategory;
  library: AudioAsset[];
  value: string | null;
  onChange: (id: string | null) => void;
  onUploaded: (asset: AudioAsset) => void;
  emptyLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = library.find((a) => a.id === value) ?? null;
  // Show this category first, then anything else the user might want to use.
  const own = library.filter((a) => a.category === category);
  const others = library.filter((a) => a.category !== category);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        {selected && <PreviewButton asset={selected} />}
        <Select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className="h-9 min-w-0 flex-1 text-sm">
          <option value="">{emptyLabel}</option>
          {value && !selected && <option value={value}>Deleted sound</option>}
          {own.length > 0 && (
            <optgroup label={audioCategoryLabel(category)}>
              {own.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatDuration(a.durationMs)})
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Other sounds">
              {others.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatDuration(a.durationMs)})
                </option>
              ))}
            </optgroup>
          )}
        </Select>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          icon={busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          aria-label={`Upload new ${audioCategoryLabel(category).toLowerCase()}`}
          onClick={async () => {
            const [file] = await pickAudioFiles(false);
            if (!file) return;
            setBusy(true);
            setError(null);
            const res = await uploadAudioFile(file, { meta: { category } });
            setBusy(false);
            if (!res.ok) return setError(res.error);
            onUploaded(res.asset);
            onChange(res.asset.id);
          }}
        >
          <span className="hidden sm:inline">Upload</span>
        </Button>
      </div>
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      {value && !selected && <p className="text-xs text-ink-faint">This sound was deleted, so scenes here play without it.</p>}
    </div>
  );
}

const volumeInput = (id: string, label: string, value: number, onChange: (v: number) => void) => (
  <label className="flex items-center gap-2 text-xs text-ink-muted" htmlFor={id}>
    {label}
    <input id={id} type="range" min={0} max={100} value={Math.round(value * 100)} onChange={(e) => onChange(Number(e.target.value) / 100)} className="w-24 accent-[var(--accent)]" />
    <span className="w-8 tabular-nums">{Math.round(value * 100)}%</span>
  </label>
);

/** Music and environmental sounds for one scene (scenario location). */
export function LocationAudioEditor({
  locationName,
  value,
  onChange,
  library,
  onUploaded,
}: {
  locationName: string;
  value: LocationAudio;
  onChange: (v: LocationAudio) => void;
  library: AudioAsset[];
  onUploaded: (asset: AudioAsset) => void;
}) {
  const music = value.music;
  const setMusic = (patch: Partial<SceneMusic>) => onChange({ ...value, music: { ...music, ...patch } });
  const where = locationName || "this location";

  return (
    <div className="space-y-5" data-testid="location-audio">
      <div className="space-y-2">
        <p className="text-sm text-ink">Background music</p>
        <Select aria-label={`Music at ${where}`} value={music.mode} onChange={(e) => setMusic({ mode: e.target.value as SceneMusic["mode"] })} className="h-9 text-sm">
          <option value="keep">Keep playing the previous scene&rsquo;s music</option>
          <option value="track">Play a track here</option>
          <option value="silence">No music here</option>
        </Select>
        {music.mode === "track" && (
          <div className="space-y-2 rounded-xl border border-line p-3">
            <AudioPicker
              label={`Music track for ${where}`}
              category="music"
              library={library}
              value={music.assetId}
              onChange={(id) => setMusic({ assetId: id })}
              onUploaded={onUploaded}
              emptyLabel="Choose music…"
            />
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                <input type="checkbox" checked={music.loop} onChange={(e) => setMusic({ loop: e.target.checked })} className="accent-[var(--accent)]" />
                Loop
              </label>
              {volumeInput(`music-vol-${where}`, "Volume", music.volume, (v) => setMusic({ volume: v }))}
            </div>
            <p className="text-xs text-ink-faint">
              Fades in when the story arrives here. If the next scene uses the same track it carries on without restarting.
            </p>
          </div>
        )}
        {music.mode === "silence" && <p className="text-xs text-ink-faint">Any music fades out when the story arrives here.</p>}
      </div>

      <div className="space-y-2">
        <p className="text-sm text-ink">Environmental sounds</p>
        {value.ambience.length === 0 && <p className="text-xs text-ink-faint">None. Add rain, wind, birdsong, a crowd, a door or a phone notification.</p>}
        {value.ambience.map((a, i) => (
          <div key={`${a.assetId}-${i}`} className="space-y-2 rounded-xl border border-line p-3" data-testid="ambience-row">
            <AudioPicker
              label={`Environmental sound ${i + 1} at ${where}`}
              category="ambience"
              library={library}
              value={a.assetId}
              onChange={(id) =>
                id
                  ? onChange({ ...value, ambience: value.ambience.map((x, j) => (j === i ? { ...x, assetId: id } : x)) })
                  : onChange({ ...value, ambience: value.ambience.filter((_, j) => j !== i) })
              }
              onUploaded={onUploaded}
            />
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                <input
                  type="checkbox"
                  checked={a.loop}
                  onChange={(e) => onChange({ ...value, ambience: value.ambience.map((x, j) => (j === i ? { ...x, loop: e.target.checked } : x)) })}
                  className="accent-[var(--accent)]"
                />
                Loop (off: play once on arrival)
              </label>
              {volumeInput(`amb-vol-${where}-${i}`, "Volume", a.volume, (v) =>
                onChange({ ...value, ambience: value.ambience.map((x, j) => (j === i ? { ...x, volume: v } : x)) }),
              )}
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => onChange({ ...value, ambience: value.ambience.filter((_, j) => j !== i) })}
                aria-label={`Remove environmental sound ${i + 1}`}
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
        <AddAmbience
          disabled={value.ambience.length >= MAX_AMBIENCE_PER_SCENE}
          library={library}
          taken={value.ambience.map((a) => a.assetId)}
          onAdd={(id) => onChange({ ...value, ambience: [...value.ambience, { assetId: id, loop: true, volume: 1 }] })}
          onUploaded={onUploaded}
        />
      </div>
    </div>
  );
}

function AddAmbience({
  disabled,
  library,
  taken,
  onAdd,
  onUploaded,
}: {
  disabled: boolean;
  library: AudioAsset[];
  taken: string[];
  onAdd: (id: string) => void;
  onUploaded: (a: AudioAsset) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => setOpen(true)}>
        Add environmental sound
      </Button>
    );
  }
  return (
    <div className="rounded-xl border border-dashed border-line-strong p-3">
      <AudioPicker
        label="New environmental sound"
        category="ambience"
        library={library.filter((a) => !taken.includes(a.id))}
        value={null}
        onChange={(id) => {
          if (id) onAdd(id);
          setOpen(false);
        }}
        onUploaded={onUploaded}
      />
    </div>
  );
}
