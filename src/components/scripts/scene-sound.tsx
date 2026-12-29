"use client";

import { useState } from "react";
import { Loader2, Music } from "lucide-react";
import { LocationAudioEditor } from "@/components/audio/location-audio-editor";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { listAudioAction } from "@/lib/audio/actions";
import { EMPTY_LOCATION_AUDIO, type AudioAsset, type LocationAudio, type SceneAudioCatalog } from "@/lib/audio/schemas";
import { cn } from "@/lib/utils/cn";

function summary(audio: LocationAudio, sounds: SceneAudioCatalog["assets"]): string {
  const { music, ambience } = audio;
  const track = music.mode === "track" ? ((music.assetId && sounds[music.assetId]?.name) || "No track chosen") : music.mode === "silence" ? "No music" : "Music carries on";
  const around = ambience.map((a) => sounds[a.assetId]?.name ?? "Deleted sound");
  return [track, ...around].join(", ");
}

/** The music and background sounds of a scene. The sound library is only loaded when this is opened. */
export function SceneSound({
  sceneName,
  value,
  sounds,
  inherited,
  onChange,
  onUploaded,
}: {
  sceneName: string;
  value: LocationAudio | undefined;
  sounds: SceneAudioCatalog["assets"];
  /** What plays when nothing is chosen here. */
  inherited: string;
  onChange: (v: LocationAudio | undefined) => void;
  onUploaded: (a: AudioAsset) => void;
}) {
  const [open, setOpen] = useState(false);
  const [library, setLibrary] = useState<AudioAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const show = async () => {
    setOpen(true);
    setError(null);
    const res = await listAudioAction().catch(() => ({ ok: false as const, error: "Your sounds couldn’t be loaded. Check your connection and try again." }));
    if (!res.ok) return setError(res.error);
    setLibrary(res.data);
    res.data.forEach(onUploaded);
  };
  return (
    <>
      <button type="button" onClick={() => void show()} className="flex items-center gap-3 rounded-xl border border-line p-2 text-left transition hover:border-accent/50" data-testid="scene-sound">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
          <Music className="h-4 w-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{value ? summary(value, sounds) : inherited}</span>
          <span className="block text-xs text-ink-muted">Music and sounds</span>
        </span>
        <span className="pr-2 text-xs text-accent">Change</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Music and sounds of ${sceneName}`} className="!w-[min(94vw,640px)]">
        <div className="grid gap-5 p-5">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Where the sound comes from">
            {[
              { own: false, label: "Same as before", hint: inherited },
              { own: true, label: "Choose for this scene", hint: "Its own music and sounds, from here on." },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                role="radio"
                aria-checked={!!value === o.own}
                onClick={() => !!value !== o.own && onChange(o.own ? EMPTY_LOCATION_AUDIO : undefined)}
                className={cn("rounded-xl border px-3.5 py-2.5 text-left transition", !!value === o.own ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}
              >
                <span className="block text-sm font-medium text-ink">{o.label}</span>
                <span className="block text-xs text-ink-muted">{o.hint}</span>
              </button>
            ))}
          </div>
          {!value ? null : error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : library ? (
            <LocationAudioEditor
              locationName={sceneName}
              value={value}
              onChange={onChange}
              library={library}
              onUploaded={(a) => {
                setLibrary((l) => [a, ...(l ?? [])]);
                onUploaded(a);
              }}
            />
          ) : (
            <p className="flex items-center gap-2 text-sm text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your sounds…
            </p>
          )}
          <Button size="sm" className="justify-self-end" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </Modal>
    </>
  );
}
