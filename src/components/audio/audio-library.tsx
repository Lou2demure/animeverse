"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Music, Pause, Pencil, Play, RefreshCw, Search, Trash2, Upload, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select } from "@/components/ui/field";
import { ListInput } from "@/components/ui/list-input";
import { Modal } from "@/components/ui/modal";
import { Badge, EmptyState } from "@/components/ui/panel";
import { deleteAudioAction, updateAudioAction } from "@/lib/audio/actions";
import { uploadAudioFile } from "@/lib/audio/client-upload";
import { getAudioEngine } from "@/lib/audio/engine";
import {
  AUDIO_ACCEPT,
  AUDIO_CATEGORIES,
  AUDIO_FORMATS_TEXT,
  MAX_AUDIO_BYTES,
  audioCategoryLabel,
  audioUrl,
  formatDuration,
  type AudioAsset,
  type AudioCategory,
  type AudioChannel,
  type StoredAudioCategory,
} from "@/lib/audio/schemas";
import { cn } from "@/lib/utils/cn";
import { formatBytes } from "@/lib/utils/format";
import { useAudio } from "./use-audio";

type UploadItem = { name: string; status: "uploading" | "done" | "error"; note?: string };

export const CHANNEL_OF: Record<StoredAudioCategory, AudioChannel> = { music: "music", ui: "sfx", ambience: "ambience", voice: "dialogue", dialogue: "dialogue" };

/** Opens a file picker for sound files. */
export function pickAudioFiles(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = AUDIO_ACCEPT;
    input.multiple = multiple;
    input.hidden = true;
    document.body.appendChild(input);
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.onchange = () => done(Array.from(input.files ?? []));
    input.addEventListener("cancel", () => done([]));
    input.click();
  });
}

/** Play / pause preview for one sound. Only one preview plays at a time. */
export function PreviewButton({ asset, size = "sm" }: { asset: Pick<AudioAsset, "name" | "storagePath" | "category">; size?: "sm" | "md" }) {
  const { previewSrc } = useAudio();
  const src = audioUrl(asset.storagePath);
  const playing = previewSrc === src;
  return (
    <button
      type="button"
      data-sfx="none"
      onClick={() => (playing ? getAudioEngine().stopPreview() : getAudioEngine().playPreview(src, CHANNEL_OF[asset.category]))}
      aria-label={`${playing ? "Pause" : "Play"} ${asset.name}`}
      aria-pressed={playing}
      className={cn(
        "grid shrink-0 place-items-center rounded-full border transition",
        size === "sm" ? "h-9 w-9" : "h-11 w-11",
        playing ? "border-accent bg-accent text-accent-ink" : "border-line-strong text-accent hover:border-accent hover:bg-accent-soft",
      )}
    >
      {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
    </button>
  );
}

/**
 * The audio library (Assets → Audio): the user's own music, interface sounds
 * and environmental sounds. Upload (drop or choose, several at once), preview,
 * rename, change category, replace the file, delete.
 */
export function AudioLibrary({
  assets,
  usage,
}: {
  assets: AudioAsset[];
  usage: { files: number; bytes: number; voiceClips?: number; voiceBytes?: number; dialogueFiles?: number; dialogueBytes?: number; maxFiles: number; maxBytes: number };
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<AudioCategory | "">("");
  const [uploadCategory, setUploadCategory] = useState<AudioCategory>("music");
  const [query, setQuery] = useState("");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const editing = assets.find((a) => a.id === editId) ?? null;

  const counts = useMemo(() => Object.fromEntries(AUDIO_CATEGORIES.map((c) => [c.value, assets.filter((a) => a.category === c.value).length])), [assets]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => (!filter || a.category === filter) && (!q || a.name.toLowerCase().includes(q) || a.tags.some((t) => t.includes(q))));
  }, [assets, filter, query]);

  async function upload(files: File[]) {
    if (!files.length || busy) return;
    const category = filter || uploadCategory;
    setBusy(true);
    setUploads(files.map((f) => ({ name: f.name, status: "uploading" })));
    for (const [i, file] of files.entries()) {
      const res = await uploadAudioFile(file, { meta: { category } });
      setUploads((u) =>
        u.map((x, j) =>
          j !== i
            ? x
            : res.ok
              ? { ...x, status: "done", note: res.duplicate ? `already in your library as "${res.asset.name}"` : undefined }
              : { ...x, status: "error", note: res.error },
        ),
      );
    }
    setBusy(false);
    router.refresh();
  }

  const usedPct = Math.min(100, Math.round((usage.bytes / usage.maxBytes) * 100));

  return (
    <div className="space-y-6" data-testid="audio-library">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl text-sm text-ink-muted">
          Your own music and sound effects. Give scenes background music and environmental sounds in a scenario&rsquo;s Visuals step, and choose interface sounds in
          Settings → Audio. Files stay private to you.
        </p>
        <div className="w-56 text-xs text-ink-muted" data-testid="audio-usage">
          <div className="mb-1 flex justify-between">
            <span>Audio storage</span>
            <span>
              {formatBytes(usage.bytes)} / {formatBytes(usage.maxBytes)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-line">
            <div className={cn("h-full rounded-full", usedPct > 90 ? "bg-danger" : "bg-accent")} style={{ width: `${usedPct}%` }} />
          </div>
          {!!usage.voiceClips && (
            <p className="mt-1 text-ink-faint" data-testid="audio-usage-voice">
              Includes {usage.voiceClips} old character voice clip{usage.voiceClips === 1 ? "" : "s"} ({formatBytes(usage.voiceBytes ?? 0)})
            </p>
          )}
          {!!usage.dialogueFiles && (
            <p className="mt-1 text-ink-faint" data-testid="audio-usage-dialogue">
              Includes {usage.dialogueFiles} dialogue recording{usage.dialogueFiles === 1 ? "" : "s"} attached to story lines ({formatBytes(usage.dialogueBytes ?? 0)})
            </p>
          )}
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void upload(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-6 text-center transition",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong",
        )}
        data-testid="audio-dropzone"
      >
        <Upload className="h-6 w-6 text-accent" />
        <p className="text-sm text-ink">Drop sound files here or</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {!filter && (
            <Select aria-label="Category for new sounds" value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value as AudioCategory)} className="h-8 w-auto text-xs">
              {AUDIO_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
          <Button variant="secondary" size="sm" disabled={busy} onClick={async () => upload(await pickAudioFiles(true))}>
            Upload sounds
          </Button>
        </div>
        <p className="text-xs text-ink-faint">
          {AUDIO_FORMATS_TEXT} · up to {Math.round(MAX_AUDIO_BYTES / 1048576)} MB each · {filter ? `adding to ${audioCategoryLabel(filter)}` : "choose the category above"} · the same file is never stored twice
        </p>
      </div>

      {uploads.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite" data-testid="audio-upload-progress">
          {uploads.map((u, i) => (
            <li key={i} className="flex items-center gap-2">
              {u.status === "uploading" && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
              {u.status === "done" && <CheckCircle2 className="h-4 w-4 text-success" />}
              {u.status === "error" && <XCircle className="h-4 w-4 text-danger" />}
              <span className={cn(u.status === "error" ? "text-danger" : u.status === "done" ? "text-success" : "text-ink-muted")}>
                {u.name}
                {u.status === "done" && (u.note ? `: ${u.note}` : " uploaded")}
                {u.status === "error" && `: ${u.note}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Sound categories" className="flex flex-wrap gap-1 rounded-2xl border border-line p-1">
          {[{ value: "" as const, short: "All" }, ...AUDIO_CATEGORIES].map((c) => (
            <button
              key={c.value || "all"}
              type="button"
              role="tab"
              aria-selected={filter === c.value}
              onClick={() => setFilter(c.value)}
              className={cn("rounded-xl px-3 py-1.5 text-sm transition", filter === c.value ? "bg-accent text-accent-ink" : "text-ink-muted hover:bg-line hover:text-ink")}
            >
              {c.value ? AUDIO_CATEGORIES.find((x) => x.value === c.value)!.label : "All"}{" "}
              <span className="opacity-70">({c.value ? counts[c.value] : assets.length})</span>
            </button>
          ))}
        </div>
        {assets.length > 0 && (
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input aria-label="Search sounds" placeholder="Search by name or tag" value={query} onChange={(e) => setQuery(e.target.value)} className="h-10 pl-9" />
          </div>
        )}
      </div>

      {assets.length === 0 ? (
        <EmptyState icon={<Music className="h-8 w-8" />} title="No sounds yet" body="Upload background music, interface sounds or environmental sounds like rain and birdsong." />
      ) : shown.length === 0 ? (
        <p className="text-sm text-ink-faint">Nothing here yet.</p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line" data-testid="audio-list">
          {shown.map((a) => (
            <li key={a.id} className="flex items-center gap-3 bg-bg-elevated/40 px-3 py-2.5" data-testid="audio-row" data-id={a.id}>
              <PreviewButton asset={a} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink">{a.name}</p>
                <p className="truncate text-xs text-ink-faint">
                  <span data-testid="audio-duration">{formatDuration(a.durationMs)}</span> · {formatBytes(a.byteSize)}
                  {a.tags.length ? ` · ${a.tags.slice(0, 3).join(", ")}` : ""}
                </p>
              </div>
              <Badge tone="violet" className="hidden sm:inline-flex">
                {AUDIO_CATEGORIES.find((c) => c.value === a.category)?.short}
              </Badge>
              <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditId(a.id)} aria-label={`Edit ${a.name}`}>
                <span className="hidden sm:inline">Edit</span>
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!editing} onClose={() => setEditId(null)} title={editing?.name ?? "Sound"}>
        {editing && <AudioDetails key={editing.id} asset={editing} onGone={() => setEditId(null)} />}
      </Modal>
    </div>
  );
}

function AudioDetails({ asset, onGone }: { asset: AudioAsset; onGone: () => void }) {
  const router = useRouter();
  const [meta, setMeta] = useState({ name: asset.name, category: asset.category, tags: asset.tags });
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [replacing, setReplacing] = useState(false);

  return (
    <div className="space-y-4 p-5" data-testid="audio-details">
      <div className="flex items-center gap-3 rounded-xl border border-line p-3">
        <PreviewButton asset={asset} size="md" />
        <div className="text-sm">
          <p className="text-ink">{asset.name}</p>
          <p className="text-xs text-ink-faint">
            {formatDuration(asset.durationMs)} · {formatBytes(asset.byteSize)} · {asset.contentType.replace("audio/", "").toUpperCase()}
          </p>
        </div>
      </div>
      <Field label="Name" htmlFor="audio-name">
        <Input id="audio-name" value={meta.name} maxLength={80} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
      </Field>
      <Field label="Category" htmlFor="audio-category">
        <Select id="audio-category" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value as AudioCategory })}>
          {AUDIO_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Tags" htmlFor="audio-tags">
        <ListInput id="audio-tags" value={meta.tags} onChange={(tags) => setMeta({ ...meta, tags })} maxItems={12} maxLength={40} placeholder="e.g. calm, night, rain" />
      </Field>
      <Button
        disabled={pending || !meta.name.trim()}
        onClick={() =>
          start(async () => {
            const res = await updateAudioAction(asset.id, meta);
            setNote(res.ok ? "Saved" : res.error);
            if (res.ok) router.refresh();
          })
        }
      >
        {pending ? "Saving…" : "Save details"}
      </Button>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-4">
        <Button
          size="sm"
          variant="ghost"
          disabled={replacing}
          icon={replacing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          onClick={async () => {
            const [file] = await pickAudioFiles(false);
            if (!file) return;
            setReplacing(true);
            getAudioEngine().stopPreview();
            const res = await uploadAudioFile(file, { replaceId: asset.id });
            setReplacing(false);
            setNote(res.ok ? "File replaced. Scenes using this sound now play the new file." : res.error);
            router.refresh();
          }}
        >
          Replace file
        </Button>
        <ConfirmButton
          variant="ghost"
          className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
          icon={<Trash2 className="h-3.5 w-3.5" />}
          title="Delete this sound?"
          body="The file is deleted permanently. Scenes that use it play without it, and saved replays skip it."
          onConfirm={async () => {
            getAudioEngine().stopPreview();
            const res = await deleteAudioAction(asset.id);
            if (!res.ok) return setNote(res.error);
            onGone();
            router.refresh();
          }}
        >
          Delete
        </ConfirmButton>
      </div>
      {note && (
        <p className="text-xs text-ink-faint" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
