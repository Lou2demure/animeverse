"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Loader2, MapPin, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { ListInput } from "@/components/ui/list-input";
import { Modal } from "@/components/ui/modal";
import { Badge, EmptyState } from "@/components/ui/panel";
import { deleteLibraryAssetAction, setLocationBackgroundAction, updateLibraryAssetAction } from "@/lib/assets/actions";
import { pickFiles, uploadAsset } from "@/lib/assets/client-upload";
import type { AssetUsage } from "@/lib/data/repository";
import {
  BACKGROUND_CATEGORIES,
  ILLUSTRATION_TRIGGERS,
  TIMES_OF_DAY,
  type Background,
  type Illustration,
  type LibraryKind,
} from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import { assetUrl, thumbUrl } from "@/lib/visuals/urls";
import { formatBytes } from "@/lib/utils/format";

type Asset = Background | Illustration;
type UploadItem = { name: string; status: "uploading" | "done" | "error"; error?: string };

const COPY = {
  background: {
    noun: "background",
    plural: "Backgrounds",
    intro: "Reusable scenery for every scenario: classrooms, bedrooms, cafés, streets, fantasy realms. Attach them to scenario locations; the story switches scenery as characters move.",
    empty: "Upload a classroom, a café or any place your stories visit.",
  },
  illustration: {
    noun: "illustration",
    plural: "Illustrations",
    intro: "Special full-screen art for big moments: a confession, a battle, the end of a chapter. Link them to story events in a scenario's Visuals step.",
    empty: "Upload cinematic art for your story's key moments.",
  },
} as const;

export function LibraryManager({
  kind,
  assets,
  usage,
  characters,
}: {
  kind: LibraryKind;
  assets: Asset[];
  usage: AssetUsage;
  characters: { id: string; name: string }[];
}) {
  const router = useRouter();
  const copy = COPY[kind];
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const open = assets.find((a) => a.id === openId) ?? null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => {
      if (category && "category" in a && a.category !== category) return false;
      if (!q) return true;
      return a.name.toLowerCase().includes(q) || a.tags.some((t) => t.includes(q)) || a.description.toLowerCase().includes(q);
    });
  }, [assets, query, category]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setUploads(files.map((f) => ({ name: f.name, status: "uploading" })));
    for (const [i, file] of files.entries()) {
      const res = await uploadAsset({ file, target: kind, meta: kind === "background" && category ? { category } : {} });
      setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: res.ok ? "done" : "error", error: res.ok ? undefined : res.error } : x)));
    }
    router.refresh();
  }

  const usedIn = (id: string) =>
    kind === "background"
      ? usage.locations.filter((l) => l.backgroundId === id).map((l) => ({ scenarioId: l.scenarioId, label: `${l.scenarioTitle} · ${l.locationName}` }))
      : usage.illustrations
          .filter((l) => l.illustrationId === id)
          .map((l) => ({ scenarioId: l.scenarioId, label: `${l.scenarioTitle} · ${ILLUSTRATION_TRIGGERS.find((t) => t.value === l.trigger)?.label ?? l.trigger}` }));

  return (
    <div className="space-y-6" data-testid={`${kind}-library`}>
      <p className="max-w-3xl text-sm text-ink-muted">{copy.intro}</p>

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
        <p className="text-sm text-ink">Drop {copy.plural.toLowerCase()} here or</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={async () => upload(await pickFiles(true))}>
          Upload {copy.plural.toLowerCase()}
        </Button>
        <p className="mt-2 text-xs text-ink-faint">PNG, JPEG, WebP or GIF · up to 10 MB each · large images are resized automatically</p>
      </div>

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

      {assets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input aria-label={`Search ${copy.plural.toLowerCase()}`} placeholder="Search by name or tag" value={query} onChange={(e) => setQuery(e.target.value)} className="h-10 pl-9" />
          </div>
          {kind === "background" && (
            <Select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} className="h-10 w-auto">
              <option value="">All categories</option>
              {BACKGROUND_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}

      {assets.length === 0 ? (
        <EmptyState icon={<Upload className="h-8 w-8" />} title={`No ${copy.plural.toLowerCase()} yet`} body={copy.empty} />
      ) : filtered.length === 0 ? (
        <p className="text-sm text-ink-faint">Nothing matches that search.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
          {filtered.map((a) => {
            const uses = usedIn(a.id);
            return (
              <button
                key={a.id}
                type="button"
                data-testid={`${kind}-card`}
                onClick={() => setOpenId(a.id)}
                className="group overflow-hidden rounded-xl border border-line bg-bg-elevated/50 text-left transition hover:border-accent"
              >
                <div className="relative aspect-video bg-black/30">
                  <AssetImage src={thumbUrl("scene-assets", a)} alt={a.name} className="h-full w-full" />
                  {uses.length > 0 && (
                    <Badge tone="violet" className="absolute right-2 top-2 bg-black/60 text-[10px]">
                      <MapPin className="h-3 w-3" /> {uses.length}
                    </Badge>
                  )}
                </div>
                <div className="px-3 py-2">
                  <p className="truncate text-sm text-ink">{a.name}</p>
                  <p className="truncate text-xs text-ink-faint">
                    {"category" in a ? BACKGROUND_CATEGORIES.find((c) => c.value === a.category)?.label : `${a.characterIds.length || "No"} character${a.characterIds.length === 1 ? "" : "s"}`}
                    {a.tags.length ? ` · ${a.tags.slice(0, 3).join(", ")}` : ""}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <Modal open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? copy.noun}>
        {open && (
          <AssetDetails
            key={open.id}
            kind={kind}
            asset={open}
            usedIn={usedIn(open.id)}
            locations={usage.locations}
            characters={characters}
            onGone={() => setOpenId(null)}
          />
        )}
      </Modal>
    </div>
  );
}

function AssetDetails({
  kind,
  asset,
  usedIn,
  locations,
  characters,
  onGone,
}: {
  kind: LibraryKind;
  asset: Asset;
  usedIn: { scenarioId: string; label: string }[];
  locations: AssetUsage["locations"];
  characters: { id: string; name: string }[];
  onGone: () => void;
}) {
  const router = useRouter();
  const [meta, setMeta] = useState({
    name: asset.name,
    description: asset.description,
    tags: asset.tags,
    category: "category" in asset ? asset.category : "custom",
    timeOfDay: "timeOfDay" in asset ? asset.timeOfDay : "any",
    characterIds: "characterIds" in asset ? asset.characterIds : [],
  });
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [replacing, setReplacing] = useState(false);
  const [assignTo, setAssignTo] = useState("");

  const save = () =>
    start(async () => {
      const payload =
        kind === "background"
          ? { name: meta.name, description: meta.description, tags: meta.tags, category: meta.category, timeOfDay: meta.timeOfDay }
          : { name: meta.name, description: meta.description, tags: meta.tags, characterIds: meta.characterIds };
      const res = await updateLibraryAssetAction(kind, asset.id, payload);
      setNote(res.ok ? "Saved" : res.error);
      if (res.ok) router.refresh();
    });

  return (
    <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div>
        <div className="overflow-hidden rounded-xl border border-line bg-black/40">
          <AssetImage src={assetUrl("scene-assets", asset.storagePath)} alt={asset.name} fit="contain" className="max-h-[60vh] w-full" loading="eager" />
        </div>
        <p className="mt-2 text-xs text-ink-faint">
          {asset.width && asset.height ? `${asset.width}×${asset.height}` : ""}
          {asset.byteSize ? ` · ${formatBytes(asset.byteSize)}` : ""}
        </p>
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">{kind === "background" ? "Used at" : "Linked in"}</p>
          {usedIn.length === 0 ? (
            <p className="text-sm text-ink-faint">Not used in any scenario yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {usedIn.map((u, i) => (
                <li key={i}>
                  <Link href={`/scenarios/${u.scenarioId}/edit?step=visuals`} className="text-accent hover:underline">
                    {u.label}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="space-y-4">
        <Field label="Name" htmlFor="asset-name">
          <Input id="asset-name" value={meta.name} maxLength={80} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
        </Field>
        {kind === "background" && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Category" htmlFor="asset-category">
              <Select id="asset-category" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value as typeof meta.category })}>
                {BACKGROUND_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Time of day" htmlFor="asset-time">
              <Select id="asset-time" value={meta.timeOfDay} onChange={(e) => setMeta({ ...meta, timeOfDay: e.target.value as typeof meta.timeOfDay })}>
                {TIMES_OF_DAY.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        {kind === "illustration" && characters.length > 0 && (
          <fieldset>
            <legend className="mb-1.5 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Characters in it</legend>
            <div className="flex flex-wrap gap-1.5">
              {characters.map((c) => {
                const on = meta.characterIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setMeta({ ...meta, characterIds: on ? meta.characterIds.filter((x) => x !== c.id) : [...meta.characterIds, c.id].slice(0, 8) })
                    }
                    className={cn("rounded-full border px-3 py-1 text-xs transition", on ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-accent")}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <Field label="Tags" htmlFor="asset-tags">
          <ListInput id="asset-tags" value={meta.tags} onChange={(tags) => setMeta({ ...meta, tags })} maxItems={12} maxLength={40} placeholder="Add a tag" />
        </Field>
        <Field label="Description" htmlFor="asset-description">
          <Textarea id="asset-description" rows={3} maxLength={1000} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
        </Field>
        <Button onClick={save} disabled={pending || !meta.name.trim()}>
          {pending ? "Saving…" : "Save details"}
        </Button>

        {kind === "background" && locations.length > 0 && (
          <div className="flex items-end gap-2 border-t border-line pt-4">
            <Field label="Use at a scenario location" htmlFor="asset-assign" className="flex-1">
              <Select id="asset-assign" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                <option value="">Choose a location…</option>
                {locations.map((l) => (
                  <option key={l.locationId} value={`${l.scenarioId}:${l.locationId}`}>
                    {l.scenarioTitle} · {l.locationName}
                    {l.backgroundId === asset.id ? " (current)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              variant="secondary"
              size="sm"
              disabled={!assignTo || pending}
              icon={<MapPin className="h-3.5 w-3.5" />}
              onClick={() =>
                start(async () => {
                  const [scenarioId, locationId] = assignTo.split(":");
                  const res = await setLocationBackgroundAction(scenarioId, locationId, asset.id);
                  setNote(res.ok ? "Assigned" : res.error);
                  if (res.ok) router.refresh();
                })
              }
            >
              Assign
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-4">
          <Button
            size="sm"
            variant="ghost"
            disabled={replacing}
            icon={replacing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            onClick={async () => {
              const [file] = await pickFiles(false);
              if (!file) return;
              setReplacing(true);
              const res = await uploadAsset({ file, target: kind, replaceId: asset.id });
              setReplacing(false);
              setNote(res.ok ? "Image replaced" : res.error);
              router.refresh();
            }}
          >
            Replace file
          </Button>
          <ConfirmButton
            variant="ghost"
            className="ml-auto text-danger hover:bg-danger/10 hover:text-danger"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            title={`Delete this ${COPY[kind].noun}?`}
            body={
              usedIn.length
                ? `It is used in ${usedIn.length} place${usedIn.length === 1 ? "" : "s"}. ${kind === "background" ? "Those locations fall back to another background." : "Those story triggers are removed."} The file is deleted permanently.`
                : "The file is deleted permanently. This can't be undone."
            }
            onConfirm={async () => {
              const res = await deleteLibraryAssetAction(kind, asset.id);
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
    </div>
  );
}
