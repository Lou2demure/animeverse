"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, ImagePlus, Loader2, Plus, RefreshCw, ScanSearch, Star, Trash2, Upload } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { ListInput } from "@/components/ui/list-input";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { pickFiles, uploadAsset } from "@/lib/assets/client-upload";
import { analyzeImageAction, deleteImageAction, moveImageAction, setPrimaryImageAction, updateImageMetaAction } from "@/lib/characters/actions";
import {
  IMAGE_CATEGORIES,
  MAX_IMAGES_PER_CHARACTER,
  STANDARD_EXPRESSIONS,
  assetKeyLabel,
  toAssetKey,
  type CharacterImage,
  type ImageMeta,
  type VisualTraits,
} from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import { formatBytes } from "@/lib/utils/format";
import { thumbUrl, assetUrl } from "@/lib/visuals/urls";

type Slot = Partial<Pick<ImageMeta, "category" | "expression" | "pose" | "outfit">>;
type UploadItem = { name: string; status: "uploading" | "done" | "error"; error?: string };

/**
 * Character art organised the way the story engine uses it: main portrait,
 * the six standard expressions, custom expressions, poses, outfits, and
 * other references. Every slot is optional; one image is enough to play.
 */
export function CharacterArt({
  characterId,
  characterName,
  images,
  otherCharacters = [],
  onApplyTraits,
}: {
  characterId: string;
  characterName: string;
  images: CharacterImage[];
  otherCharacters?: { id: string; name: string }[];
  onApplyTraits?: (t: VisualTraits) => void;
}) {
  const router = useRouter();
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [naming, setNaming] = useState<"expression" | "pose" | "outfit" | null>(null);
  const remaining = MAX_IMAGES_PER_CHARACTER - images.length;
  const open = images.find((i) => i.id === openId) ?? null;

  async function upload(files: File[], slot: Slot = {}) {
    const list = files.slice(0, Math.max(0, remaining));
    if (!list.length) return;
    setUploads(list.map((f) => ({ name: f.name, status: "uploading" })));
    for (const [i, file] of list.entries()) {
      // Several files into one named slot: only the first takes the slot key.
      const meta = i === 0 || !slot.category ? slot : { category: slot.category };
      const res = await uploadAsset({ file, target: "character", characterId, meta });
      setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: res.ok ? "done" : "error", error: res.ok ? undefined : res.error } : x)));
    }
    router.refresh();
  }

  const pickInto = async (slot: Slot, multiple = false) => upload(await pickFiles(multiple), slot);

  const main = images.filter((i) => i.category === "main");
  const byExpression = (key: string) => images.find((i) => i.expression === key && i.category !== "reference_sheet");
  const customExpressions = [...new Set(images.map((i) => i.expression).filter((e): e is string => !!e && !STANDARD_EXPRESSIONS.includes(e as never)))];
  const poses = images.filter((i) => i.category === "pose");
  const outfits = images.filter((i) => i.category === "outfit");
  const other = images.filter((i) => i.category === "other" || i.category === "reference_sheet");

  return (
    <div className="space-y-8" data-testid="character-art">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-sm text-ink-muted">
          Upload your own artwork for {characterName || "this character"}. During the story the right expression, pose and outfit is
          picked from these. Only one image is needed; empty slots fall back to the closest match or the main portrait. Files stay private
          to you.
        </p>
        <Badge>
          {images.length}/{MAX_IMAGES_PER_CHARACTER} images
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
            upload(Array.from(e.dataTransfer.files));
          }}
          className={cn(
            "flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-6 text-center transition",
            dragging ? "border-accent bg-accent-soft" : "border-line-strong",
          )}
        >
          <Upload className="mb-2 h-6 w-6 text-accent" />
          <p className="text-sm text-ink">Drop images here to add them, then sort them into slots</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => pickInto({}, true)}>
            Choose files
          </Button>
          <p className="mt-2 text-xs text-ink-faint">PNG (transparent sprites welcome), JPEG, WebP or GIF · up to 10 MB each</p>
        </div>
      )}

      {uploads.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite">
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

      <Group title="Main portrait" hint="The default look. Used whenever nothing more specific exists.">
        {main.map((img) => (
          <Tile key={img.id} image={img} caption={img.label || "Main portrait"} onOpen={() => setOpenId(img.id)} />
        ))}
        {main.length === 0 && <EmptyTile label="Main portrait" onClick={() => pickInto({ category: "main" })} disabled={remaining <= 0} />}
      </Group>

      <Group title="Expressions" hint="Neutral is the fallback for any expression you haven't uploaded.">
        {STANDARD_EXPRESSIONS.map((e) => {
          const img = byExpression(e);
          return img ? (
            <Tile key={e} image={img} caption={assetKeyLabel(e)} onOpen={() => setOpenId(img.id)} />
          ) : (
            <EmptyTile key={e} label={assetKeyLabel(e)} onClick={() => pickInto({ category: "expression", expression: e })} disabled={remaining <= 0} />
          );
        })}
        {customExpressions.map((e) => {
          const img = byExpression(e)!;
          return <Tile key={e} image={img} caption={assetKeyLabel(e)} badge="custom" onOpen={() => setOpenId(img.id)} />;
        })}
        <NewNamedTile
          label="Custom expression"
          active={naming === "expression"}
          onStart={() => setNaming("expression")}
          onCancel={() => setNaming(null)}
          onName={(name) => {
            setNaming(null);
            pickInto({ category: "expression", expression: name });
          }}
          disabled={remaining <= 0}
        />
      </Group>

      <Group title="Poses" hint="e.g. arms crossed, waving, sitting.">
        {poses.map((img) => (
          <Tile key={img.id} image={img} caption={img.pose ? assetKeyLabel(img.pose) : img.label || "Pose"} onOpen={() => setOpenId(img.id)} />
        ))}
        <NewNamedTile
          label="Pose"
          active={naming === "pose"}
          onStart={() => setNaming("pose")}
          onCancel={() => setNaming(null)}
          onName={(name) => {
            setNaming(null);
            pickInto({ category: "pose", pose: name });
          }}
          disabled={remaining <= 0}
        />
      </Group>

      <Group title="Alternative outfits" hint="e.g. school uniform, casual, festival yukata.">
        {outfits.map((img) => (
          <Tile key={img.id} image={img} caption={img.outfit ? assetKeyLabel(img.outfit) : img.label || "Outfit"} onOpen={() => setOpenId(img.id)} />
        ))}
        <NewNamedTile
          label="Outfit"
          active={naming === "outfit"}
          onStart={() => setNaming("outfit")}
          onCancel={() => setNaming(null)}
          onName={(name) => {
            setNaming(null);
            pickInto({ category: "outfit", outfit: name });
          }}
          disabled={remaining <= 0}
        />
      </Group>

      {other.length > 0 && (
        <Group title="Other and reference sheets" hint="Reference sheets are never shown on stage. Sort 'other' images into a slot to use them in play.">
          {other.map((img) => (
            <Tile key={img.id} image={img} caption={img.label || (img.category === "reference_sheet" ? "Reference sheet" : "Unsorted")} onOpen={() => setOpenId(img.id)} />
          ))}
        </Group>
      )}

      <Modal open={!!open} onClose={() => setOpenId(null)} title={open?.label || "Image details"}>
        {open && (
          <ImageDetails
            key={open.id}
            characterId={characterId}
            image={open}
            otherCharacters={otherCharacters}
            onApplyTraits={onApplyTraits}
            onGone={() => setOpenId(null)}
          />
        )}
      </Modal>
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="font-display text-lg font-semibold">{title}</h3>
      <p className="mb-3 text-xs text-ink-faint">{hint}</p>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6">{children}</div>
    </section>
  );
}

function Tile({ image, caption, badge, onOpen }: { image: CharacterImage; caption: string; badge?: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="art-tile"
      className="group overflow-hidden rounded-xl border border-line bg-bg-elevated/50 text-left transition hover:border-accent focus-visible:border-accent"
    >
      <div className="checkerboard relative aspect-[3/4]">
        <AssetImage src={thumbUrl("character-images", image)} alt={caption} fit="contain" className="h-full w-full" />
        {image.isPrimary && <Star className="absolute left-1.5 top-1.5 h-4 w-4 fill-gold text-gold drop-shadow" aria-label="Primary" />}
        {badge && (
          <Badge tone="violet" className="absolute right-1.5 top-1.5 bg-black/60 text-[10px]">
            {badge}
          </Badge>
        )}
      </div>
      <p className="truncate px-2 py-1.5 text-xs capitalize text-ink-muted group-hover:text-ink">{caption}</p>
    </button>
  );
}

function EmptyTile({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Upload ${label}`}
      className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-line-strong text-ink-faint transition hover:border-accent hover:text-accent disabled:opacity-40"
    >
      <ImagePlus className="h-5 w-5" />
      <span className="text-xs capitalize">{label}</span>
    </button>
  );
}

function NewNamedTile({
  label,
  active,
  onStart,
  onCancel,
  onName,
  disabled,
}: {
  label: string;
  active: boolean;
  onStart: () => void;
  onCancel: () => void;
  onName: (key: string) => void;
  disabled?: boolean;
}) {
  const [value, setValue] = useState("");
  if (!active) {
    return (
      <button
        type="button"
        onClick={onStart}
        disabled={disabled}
        className="flex aspect-[3/4] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-ink-faint transition hover:border-accent hover:text-accent disabled:opacity-40"
      >
        <Plus className="h-5 w-5" />
        <span className="text-xs">{label}</span>
      </button>
    );
  }
  const key = toAssetKey(value);
  return (
    <form
      className="col-span-2 flex flex-col justify-center gap-2 rounded-xl border border-accent p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (key) onName(key);
      }}
    >
      <label className="text-xs text-ink-muted" htmlFor={`new-${label}`}>
        Name the {label.toLowerCase()}
      </label>
      <Input id={`new-${label}`} autoFocus value={value} maxLength={40} onChange={(e) => setValue(e.target.value)} placeholder="e.g. smug" className="h-9 text-sm" />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!key}>
          Choose image
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ImageDetails({
  characterId,
  image,
  otherCharacters,
  onApplyTraits,
  onGone,
}: {
  characterId: string;
  image: CharacterImage;
  otherCharacters: { id: string; name: string }[];
  onApplyTraits?: (t: VisualTraits) => void;
  onGone: () => void;
}) {
  const router = useRouter();
  const [meta, setMeta] = useState({
    category: image.category,
    label: image.label,
    description: image.description,
    expression: image.expression ?? "",
    pose: image.pose ?? "",
    outfit: image.outfit ?? "",
    tags: image.tags,
  });
  const [extracted, setExtracted] = useState(image.extractedDescription);
  const [traits, setTraits] = useState<VisualTraits | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"analyze" | "replace" | null>(null);
  const [moveTo, setMoveTo] = useState("");

  const dirty =
    meta.category !== image.category ||
    meta.label !== image.label ||
    meta.description !== image.description ||
    toAssetKey(meta.expression) !== (image.expression ?? "") ||
    toAssetKey(meta.pose) !== (image.pose ?? "") ||
    toAssetKey(meta.outfit) !== (image.outfit ?? "") ||
    meta.tags.join() !== image.tags.join();

  const save = () =>
    start(async () => {
      const res = await updateImageMetaAction(characterId, image.id, {
        ...meta,
        expression: meta.expression || null,
        pose: meta.pose || null,
        outfit: meta.outfit || null,
      });
      setNote(res.ok ? "Saved" : res.error);
      if (res.ok) router.refresh();
    });

  const customExpression = meta.expression && !STANDARD_EXPRESSIONS.includes(toAssetKey(meta.expression) as never);

  return (
    <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <div className="checkerboard overflow-hidden rounded-xl border border-line">
          <AssetImage src={assetUrl("character-images", image.storagePath)} alt={image.label || "Character image"} fit="contain" className="max-h-[60vh] w-full" loading="eager" />
        </div>
        <p className="mt-2 text-xs text-ink-faint">
          {image.width && image.height ? `${image.width}×${image.height}` : ""}
          {image.byteSize ? ` · ${formatBytes(image.byteSize)}` : ""}
          {image.hasAlpha ? " · transparent" : ""}
        </p>
      </div>
      <div className="space-y-4">
        <Field label="Name" htmlFor="img-label">
          <Input id="img-label" value={meta.label} maxLength={80} onChange={(e) => setMeta({ ...meta, label: e.target.value })} />
        </Field>
        <Field label="Category" htmlFor="img-category">
          <Select id="img-category" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value as typeof meta.category })}>
            {IMAGE_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Expression" htmlFor="img-expression">
            <Select
              id="img-expression"
              value={customExpression ? "__custom" : toAssetKey(meta.expression)}
              onChange={(e) => setMeta({ ...meta, expression: e.target.value === "__custom" ? "custom" : e.target.value })}
            >
              <option value="">None</option>
              {STANDARD_EXPRESSIONS.map((x) => (
                <option key={x} value={x}>
                  {assetKeyLabel(x)}
                </option>
              ))}
              <option value="__custom">Custom…</option>
            </Select>
          </Field>
          <Field label="Pose" htmlFor="img-pose">
            <Input id="img-pose" value={meta.pose} maxLength={40} placeholder="optional" onChange={(e) => setMeta({ ...meta, pose: e.target.value })} />
          </Field>
          <Field label="Outfit" htmlFor="img-outfit">
            <Input id="img-outfit" value={meta.outfit} maxLength={40} placeholder="optional" onChange={(e) => setMeta({ ...meta, outfit: e.target.value })} />
          </Field>
        </div>
        {customExpression && (
          <Field label="Custom expression name" htmlFor="img-custom-expression">
            <Input id="img-custom-expression" value={meta.expression} maxLength={40} onChange={(e) => setMeta({ ...meta, expression: e.target.value })} />
          </Field>
        )}
        <Field label="Tags" htmlFor="img-tags">
          <ListInput id="img-tags" value={meta.tags} onChange={(tags) => setMeta({ ...meta, tags })} maxItems={12} maxLength={40} placeholder="Add a tag" />
        </Field>
        <Field label="Description" htmlFor="img-description">
          <Textarea
            id="img-description"
            rows={2}
            maxLength={1000}
            value={meta.description}
            placeholder="What does this image show?"
            onChange={(e) => setMeta({ ...meta, description: e.target.value })}
          />
        </Field>
        <Button onClick={save} disabled={!dirty || pending}>
          {pending ? "Saving…" : "Save details"}
        </Button>

        {extracted && (
          <div className="rounded-xl bg-violet/10 p-3 text-xs text-ink-muted">
            <p className="mb-1 font-medium text-violet">Detected from image</p>
            <p>{extracted}</p>
            {traits && onApplyTraits && (
              <button type="button" className="mt-2 text-accent hover:underline" onClick={() => onApplyTraits(traits)}>
                Use as visual consistency notes
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-4">
          {!image.isPrimary && (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              icon={<Star className="h-3.5 w-3.5" />}
              onClick={() =>
                start(async () => {
                  const res = await setPrimaryImageAction(characterId, image.id);
                  setNote(res.ok ? "Now the primary image" : res.error);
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
            disabled={busy !== null}
            icon={busy === "replace" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            onClick={async () => {
              const [file] = await pickFiles(false);
              if (!file) return;
              setBusy("replace");
              const res = await uploadAsset({ file, target: "character", characterId, replaceId: image.id });
              setBusy(null);
              setNote(res.ok ? "Image replaced" : res.error);
              router.refresh();
            }}
          >
            Replace file
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy !== null}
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
            Describe with AI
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
              if (!res.ok) return setNote(res.error);
              onGone();
              router.refresh();
            }}
          >
            Delete
          </ConfirmButton>
        </div>

        {otherCharacters.length > 0 && (
          <div className="flex items-end gap-2">
            <Field label="Assign to another character" htmlFor="img-move" className="flex-1">
              <Select id="img-move" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                <option value="">Choose a character…</option>
                {otherCharacters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="secondary"
              size="sm"
              disabled={!moveTo || pending}
              icon={<ArrowRightLeft className="h-3.5 w-3.5" />}
              onClick={() =>
                start(async () => {
                  const res = await moveImageAction(characterId, image.id, moveTo);
                  if (!res.ok) return setNote(res.error);
                  onGone();
                  router.refresh();
                })
              }
            >
              Move
            </Button>
          </div>
        )}
        {note && (
          <p className="text-xs text-ink-faint" role="status">
            {note}
          </p>
        )}
      </div>
    </div>
  );
}
