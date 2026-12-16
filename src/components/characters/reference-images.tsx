"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ScanSearch, Star, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input, Select, Textarea } from "@/components/ui/field";
import { Badge, Panel } from "@/components/ui/panel";
import { analyzeImageAction, deleteImageAction, setPrimaryImageAction, updateImageMetaAction } from "@/lib/characters/actions";
import { IMAGE_CATEGORIES, MAX_IMAGES_PER_CHARACTER, type CharacterImage, type VisualTraits } from "@/lib/data/schemas";
import { prepareImageForUpload } from "@/lib/utils/prepare-upload";
import { cn } from "@/lib/utils/cn";

type UploadItem = { name: string; status: "uploading" | "done" | "error"; error?: string };

export function ReferenceImages({
  characterId,
  characterName,
  images,
  onApplyTraits,
}: {
  characterId: string;
  characterName: string;
  images: CharacterImage[];
  onApplyTraits: (t: VisualTraits) => void;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const remaining = MAX_IMAGES_PER_CHARACTER - images.length;

  async function handleFiles(files: FileList | File[]) {
    const list = Array.from(files).slice(0, Math.max(0, remaining));
    if (!list.length) return;
    setUploads(list.map((f) => ({ name: f.name, status: "uploading" })));
    for (const [i, original] of list.entries()) {
      try {
        const file = await prepareImageForUpload(original);
        const body = new FormData();
        body.set("file", file);
        const res = await fetch(`/api/characters/${characterId}/images`, { method: "POST", body });
        const json = await res.json().catch(() => ({ ok: false, error: `Upload failed (${res.status})` }));
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: json.ok ? "done" : "error", error: json.error } : x)));
      } catch {
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: "error", error: "Network error" } : x)));
      }
    }
    router.refresh();
  }

  return (
    <Panel className="p-6 sm:p-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">Artwork</p>
          <h2 className="font-display text-2xl font-semibold">Reference images</h2>
          <p className="mt-1 max-w-xl text-sm text-ink-muted">
            Main look, outfits, expressions, poses or full reference sheets. These keep {characterName || "your character"} consistent in
            generated art. Images stay private to you.
          </p>
        </div>
        <Badge>
          {images.length}/{MAX_IMAGES_PER_CHARACTER}
        </Badge>
      </div>

      {remaining > 0 && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={cn(
            "mb-6 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition",
            dragging ? "border-accent bg-accent-soft" : "border-line-strong",
          )}
        >
          <Upload className="mb-2 h-7 w-7 text-accent" />
          <p className="text-sm text-ink">Drop images here or</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => input.current?.click()}>
            Choose files
          </Button>
          <p className="mt-2 text-xs text-ink-faint">PNG, JPEG, WebP or GIF · up to 10 MB · large images are resized automatically</p>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            className="sr-only"
            aria-label="Upload reference images"
            onChange={(e) => {
              if (e.target.files) handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
      )}

      {uploads.length > 0 && (
        <ul className="mb-6 space-y-1 text-sm" aria-live="polite">
          {uploads.map((u, i) => (
            <li key={i} className="flex items-center gap-2">
              {u.status === "uploading" && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
              <span className={cn(u.status === "error" ? "text-danger" : u.status === "done" ? "text-success" : "text-ink-muted")}>
                {u.name}
                {u.status === "done" && " uploaded"}
                {u.status === "error" && `: ${u.error}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {images.length === 0 ? (
        <p className="text-sm text-ink-faint">No images yet.</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {images.map((img) => (
            <ImageCard key={`${img.id}-${img.isPrimary}`} characterId={characterId} image={img} onApplyTraits={onApplyTraits} />
          ))}
        </div>
      )}
    </Panel>
  );
}

function ImageCard({
  characterId,
  image,
  onApplyTraits,
}: {
  characterId: string;
  image: CharacterImage;
  onApplyTraits: (t: VisualTraits) => void;
}) {
  const router = useRouter();
  const [meta, setMeta] = useState({ category: image.category, label: image.label, description: image.description });
  const [extracted, setExtracted] = useState(image.extractedDescription);
  const [traits, setTraits] = useState<VisualTraits | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"analyze" | null>(null);

  const persist = (patch: Partial<typeof meta>) =>
    start(async () => {
      const res = await updateImageMetaAction(characterId, image.id, patch);
      setNote(res.ok ? "Saved" : res.error);
    });

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-bg-elevated/50" data-testid="reference-image">
      <div className="relative aspect-[4/3] bg-black/40">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/files/character-images/${image.storagePath}`} alt={image.label || "Reference image"} className="h-full w-full object-contain" />
        {image.isPrimary && (
          <Badge tone="gold" className="absolute left-3 top-3 bg-black/60">
            <Star className="h-3 w-3 fill-current" /> Primary
          </Badge>
        )}
      </div>
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2">
          <Select
            aria-label="Image category"
            value={meta.category}
            onChange={(e) => {
              const category = e.target.value as typeof meta.category;
              setMeta((m) => ({ ...m, category }));
              persist({ category });
            }}
            className="h-9 text-xs"
          >
            {IMAGE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
          <Input
            aria-label="Image label"
            value={meta.label}
            placeholder="Label"
            maxLength={80}
            className="h-9 text-xs"
            onChange={(e) => setMeta((m) => ({ ...m, label: e.target.value }))}
            onBlur={() => meta.label !== image.label && persist({ label: meta.label })}
          />
        </div>
        <Textarea
          aria-label="Image description"
          value={meta.description}
          rows={2}
          maxLength={1000}
          placeholder="What does this image show? e.g. winter uniform, angry expression"
          className="min-h-0 text-xs"
          onChange={(e) => setMeta((m) => ({ ...m, description: e.target.value }))}
          onBlur={() => meta.description !== image.description && persist({ description: meta.description })}
        />

        {extracted && (
          <div className="rounded-xl bg-violet/10 p-3 text-xs text-ink-muted">
            <p className="mb-1 font-medium text-violet">Detected from image</p>
            <p>{extracted}</p>
            {traits && (
              <button type="button" className="mt-2 text-accent hover:underline" onClick={() => onApplyTraits(traits)}>
                Use as visual consistency notes
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          {!image.isPrimary && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              icon={<Star className="h-3.5 w-3.5" />}
              onClick={() =>
                start(async () => {
                  const res = await setPrimaryImageAction(characterId, image.id);
                  if (!res.ok) setNote(res.error);
                  router.refresh();
                })
              }
            >
              Make primary
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy === "analyze"}
            icon={busy === "analyze" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
            onClick={async () => {
              setBusy("analyze");
              const res = await analyzeImageAction(characterId, image.id);
              setBusy(null);
              if (!res.ok) return setNote(res.error);
              setExtracted(res.data.description);
              setTraits(res.data.traits);
              setNote(res.data.isMock ? "Demo analysis (no AI provider connected)" : `Analysed · ${res.data.confidence} confidence`);
            }}
          >
            Analyse
          </Button>
          <ConfirmButton
            variant="ghost"
            className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
            disabled={pending}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            title="Delete this image?"
            body="The image file is removed permanently. This can't be undone."
            onConfirm={async () => {
              const res = await deleteImageAction(characterId, image.id);
              if (!res.ok) setNote(res.error);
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
    </div>
  );
}
