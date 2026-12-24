"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Pause, Play, RefreshCw, Upload, X } from "lucide-react";
import { useAudio } from "@/components/audio/use-audio";
import { Button } from "@/components/ui/button";
import { measureDuration, precheckAudio, uploadAudioFile } from "@/lib/audio/client-upload";
import { getAudioEngine } from "@/lib/audio/engine";
import { AUDIO_ACCEPT, AUDIO_FORMATS_TEXT, audioNameFromFile, formatDuration, toDialogueAudio, type DialogueAudio } from "@/lib/audio/schemas";
import { BLOCK_AUDIO_KINDS, type BlockAudio, type BlockAudioKind } from "@/lib/scripts/format";
import { cn } from "@/lib/utils/cn";

/** Play/pause for a file, on the dialogue channel (so the dialogue volume applies to the preview too). */
function PreviewToggle({ src, label }: { src: string; label: string }) {
  const { previewSrc } = useAudio();
  const playing = previewSrc === src;
  return (
    <button
      type="button"
      data-sfx="none"
      onClick={() => (playing ? getAudioEngine().stopPreview() : getAudioEngine().playPreview(src, "dialogue"))}
      aria-label={`${playing ? "Pause" : "Play"} ${label}`}
      aria-pressed={playing}
      className={cn(
        "grid h-8 w-8 shrink-0 place-items-center rounded-full border transition",
        playing ? "border-accent bg-accent text-accent-ink" : "border-line-strong text-accent hover:border-accent hover:bg-accent-soft",
      )}
    >
      {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
    </button>
  );
}

type Pending = { file: File; url: string; durationMs: number | null; kind: BlockAudioKind };

/**
 * A text block's own audio: upload a recording or a short voice clip, hear
 * it before it is attached, switch between the two uses, replace or remove
 * it. The file goes to the private audio storage the moment it is attached;
 * the block only keeps its id, saved with the script like any other change.
 * Removing or replacing never deletes the file at once (undo and other
 * blocks may still use it); files no block uses are cleaned up a day later.
 */
export function BlockAudioEditor({
  value,
  file,
  blockLabel,
  onChange,
  onUploaded,
}: {
  value: BlockAudio | undefined;
  /** The attached file, if it is known (missing: deleted since). */
  file: DialogueAudio | undefined;
  blockLabel: string;
  onChange: (next: BlockAudio | undefined) => void;
  onUploaded: (a: DialogueAudio) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Free the local copy and stop its preview when it is attached, dropped or the block closes.
  const pendingUrl = pending?.url;
  useEffect(() => {
    if (!pendingUrl) return;
    return () => {
      const engine = getAudioEngine();
      if (engine.getSnapshot().previewSrc === pendingUrl) engine.stopPreview();
      URL.revokeObjectURL(pendingUrl);
    };
  }, [pendingUrl]);

  const choose = async (f: File | undefined) => {
    setError(null);
    setNote(null);
    if (!f) return;
    const problem = precheckAudio(f);
    if (problem) return setError(problem);
    const url = URL.createObjectURL(f);
    setPending({ file: f, url, durationMs: null, kind: value?.kind ?? "recording" });
    const ms = await measureDuration(f);
    setPending((p) => (p && p.url === url ? { ...p, durationMs: ms } : p));
  };

  const attach = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    const res = await uploadAudioFile(pending.file, { meta: { name: audioNameFromFile(pending.file.name), category: "dialogue", tags: [] } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    const a = toDialogueAudio(res.asset);
    if (!a) return setError("That upload couldn't be attached. Please try again.");
    onUploaded(a);
    const replaced = !!value;
    onChange({ assetId: a.id, kind: pending.kind });
    setPending(null);
    setNote(res.duplicate ? "You had uploaded this file before, so it was reused." : replaced ? "Audio replaced." : "Audio attached.");
  };

  const picker = (
    <input
      ref={input}
      type="file"
      accept={AUDIO_ACCEPT}
      className="sr-only"
      tabIndex={-1}
      aria-label={`Audio file for ${blockLabel}`}
      data-testid="block-audio-input"
      onChange={(e) => {
        void choose(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  return (
    <div className="grid gap-2 rounded-xl border border-line bg-bg-elevated/40 p-3" data-testid="block-audio-editor" data-attached={value?.assetId ?? ""} data-kind={value?.kind ?? ""}>
      <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
        <Mic className="h-3.5 w-3.5 text-accent" aria-hidden /> Audio for this block <span className="font-normal text-ink-faint">(optional)</span>
      </div>
      {picker}

      {pending ? (
        <div className="grid gap-2" data-testid="block-audio-pending">
          <div className="flex min-w-0 items-center gap-2">
            <PreviewToggle src={pending.url} label={`the chosen file ${pending.file.name}`} />
            <span className="min-w-0 flex-1 truncate text-sm text-ink" title={pending.file.name}>
              {pending.file.name}
            </span>
            <span className="text-xs tabular-nums text-ink-faint">{formatDuration(pending.durationMs)}</span>
          </div>
          <KindChoice value={pending.kind} onChange={(kind) => setPending({ ...pending, kind })} name={`kind-pending-${blockLabel}`} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={attach} disabled={busy} icon={busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}>
              {busy ? "Uploading…" : value ? "Use this file" : "Attach"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPending(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : value ? (
        <div className="grid gap-2" data-testid="block-audio-attached">
          <div className="flex min-w-0 items-center gap-2">
            {file ? <PreviewToggle src={file.src} label={file.name} /> : <span className="grid h-8 w-8 place-items-center text-gold">!</span>}
            <span className="min-w-0 flex-1 truncate text-sm text-ink" data-testid="block-audio-name">
              {file ? file.name : "This file is no longer available"}
            </span>
            {file && <span className="text-xs tabular-nums text-ink-faint">{formatDuration(file.durationMs)}</span>}
          </div>
          <KindChoice value={value.kind} onChange={(kind) => onChange({ ...value, kind })} name={`kind-${blockLabel}`} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => input.current?.click()} aria-label={`Replace the audio of ${blockLabel}`}>
              Replace
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={<X className="h-3.5 w-3.5" />}
              onClick={() => {
                getAudioEngine().stopPreview();
                onChange(undefined);
                setNote("Audio removed.");
              }}
              aria-label={`Remove the audio of ${blockLabel}`}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" icon={<Upload className="h-3.5 w-3.5" />} onClick={() => input.current?.click()} aria-label={`Add audio to ${blockLabel}`}>
            Add audio
          </Button>
          <span className="text-xs text-ink-faint">A recording of the line, or a short clip (laugh, gasp, sigh). {AUDIO_FORMATS_TEXT}.</span>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-danger" data-testid="block-audio-error">
          {error}
        </p>
      )}
      {note && !error && (
        <p role="status" className="text-xs text-ink-faint" data-testid="block-audio-note">
          {note}
        </p>
      )}
    </div>
  );
}

function KindChoice({ value, onChange, name }: { value: BlockAudioKind; onChange: (k: BlockAudioKind) => void; name: string }) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">How the audio is used</legend>
      {BLOCK_AUDIO_KINDS.map((k) => (
        <label
          key={k.value}
          title={k.hint}
          className={cn(
            "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs",
            value === k.value ? "border-accent/60 bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-line-strong",
          )}
        >
          <input type="radio" name={name} value={k.value} checked={value === k.value} onChange={() => onChange(k.value)} className="accent-[var(--accent)]" />
          {k.label}
        </label>
      ))}
    </fieldset>
  );
}
