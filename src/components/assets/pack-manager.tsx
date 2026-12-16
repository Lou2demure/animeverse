"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { applyPackAction, deletePackAction, savePackAction } from "@/lib/assets/actions";
import type { AssetPack, PackItem, PackItemKind } from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";

export type PackAsset = { id: string; name: string; thumb: string | null };
type Library = Record<PackItemKind, PackAsset[]>;

const SECTIONS: { kind: PackItemKind; title: string; empty: string }[] = [
  { kind: "character", title: "Characters", empty: "No characters yet." },
  { kind: "background", title: "Backgrounds", empty: "No backgrounds uploaded yet." },
  { kind: "illustration", title: "Illustrations", empty: "No illustrations uploaded yet." },
];

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Asset packs: named bundles of characters (with all their art),
 * backgrounds and illustrations that can be added to any scenario in one go.
 */
export function PackManager({ packs, library, scenarios }: { packs: AssetPack[]; library: Library; scenarios: { id: string; title: string }[] }) {
  const [editing, setEditing] = useState<AssetPack | "new" | null>(null);
  const lookup = new Map<string, PackAsset>(SECTIONS.flatMap((s) => library[s.kind].map((a) => [`${s.kind}:${a.id}`, a] as const)));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-ink-muted">
          Bundle characters, backgrounds and illustrations you use together, then add the whole set to any scenario: characters join the cast, backgrounds become locations, illustrations get a trigger you can edit.
        </p>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing("new")}>
          New pack
        </Button>
      </div>

      {packs.length === 0 ? (
        <EmptyState icon={<Package className="h-8 w-8" />} title="No packs yet" body="Create a pack from the art you've uploaded, such as a school set with its cast, classroom and rooftop." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {packs.map((p) => (
            <PackCard key={p.id} pack={p} lookup={lookup} scenarios={scenarios} onEdit={() => setEditing(p)} />
          ))}
        </div>
      )}

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New pack" : "Edit pack"}>
        {editing !== null && <PackEditor key={editing === "new" ? "new" : editing.id} pack={editing === "new" ? null : editing} library={library} onDone={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}

function PackCard({
  pack,
  lookup,
  scenarios,
  onEdit,
}: {
  pack: AssetPack;
  lookup: Map<string, PackAsset>;
  scenarios: { id: string; title: string }[];
  onEdit: () => void;
}) {
  const router = useRouter();
  const [scenarioId, setScenarioId] = useState("");
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const items = pack.items.map((i) => ({ ...i, asset: lookup.get(`${i.kind}:${i.id}`) })).filter((i) => i.asset);
  const count = (k: PackItemKind) => items.filter((i) => i.kind === k).length;

  function apply() {
    start(async () => {
      setNote(null);
      const res = await applyPackAction(pack.id, scenarioId);
      if (!res.ok) return setNote({ ok: false, text: res.error });
      const r = res.data;
      const title = scenarios.find((s) => s.id === scenarioId)?.title ?? "the scenario";
      const added = [
        r.characters && plural(r.characters, "character", "characters"),
        r.locations && plural(r.locations, "location", "locations"),
        r.illustrations && plural(r.illustrations, "illustration", "illustrations"),
      ].filter(Boolean);
      setNote({
        ok: true,
        text:
          (added.length ? `Added ${added.join(", ")} to ${title}.` : `Everything in this pack is already in ${title}.`) +
          (r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}.` : ""),
        href: `/scenarios/${scenarioId}/edit?step=visuals`,
      });
      router.refresh();
    });
  }

  return (
    <Panel className="space-y-3 p-5" data-testid="pack-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold text-ink">{pack.name}</h3>
          {pack.description && <p className="text-sm text-ink-muted">{pack.description}</p>}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="sm" icon={<Pencil className="h-4 w-4" />} onClick={onEdit} aria-label={`Edit ${pack.name}`}>
            Edit
          </Button>
          <ConfirmButton
            variant="ghost"
            icon={<Trash2 className="h-4 w-4" />}
            title={`Delete "${pack.name}"?`}
            body="Only the pack is deleted. The characters, backgrounds and illustrations in it stay, and so do scenarios it was added to."
            onConfirm={async () => {
              const res = await deletePackAction(pack.id);
              if (!res.ok) setNote({ ok: false, text: res.error });
              else router.refresh();
            }}
          >
            Delete
          </ConfirmButton>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 text-xs">
        <Badge>{plural(count("character"), "character", "characters")}</Badge>
        <Badge>{plural(count("background"), "background", "backgrounds")}</Badge>
        <Badge>{plural(count("illustration"), "illustration", "illustrations")}</Badge>
      </div>
      {items.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {items.slice(0, 8).map((i) => (
            <Thumb key={`${i.kind}:${i.id}`} asset={i.asset!} round={i.kind === "character"} />
          ))}
          {items.length > 8 && <span className="self-center text-xs text-ink-faint">+{items.length - 8}</span>}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
        <label className="min-w-0 flex-1 text-xs text-ink-muted">
          Add to scenario
          <Select value={scenarioId} onChange={(e) => setScenarioId(e.target.value)} className="mt-1" aria-label={`Scenario for ${pack.name}`}>
            <option value="">Choose a scenario…</option>
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </Select>
        </label>
        <Button size="sm" onClick={apply} disabled={!scenarioId || pending || items.length === 0}>
          {pending ? "Adding…" : "Add"}
        </Button>
      </div>
      {scenarios.length === 0 && <p className="text-xs text-ink-faint">Create a scenario first to add this pack to it.</p>}
      {note && (
        <p role={note.ok ? "status" : "alert"} className={cn("text-sm", note.ok ? "text-success" : "text-danger")}>
          {note.text}{" "}
          {note.ok && note.href && (
            <Link href={note.href} className="underline">
              Review the scenario visuals
            </Link>
          )}
        </p>
      )}
    </Panel>
  );
}

function PackEditor({ pack, library, onDone }: { pack: AssetPack | null; library: Library; onDone: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(pack?.name ?? "");
  const [description, setDescription] = useState(pack?.description ?? "");
  const [items, setItems] = useState<PackItem[]>(pack?.items ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const has = (kind: PackItemKind, id: string) => items.some((i) => i.kind === kind && i.id === id);
  const toggle = (kind: PackItemKind, id: string) =>
    setItems((cur) => (cur.some((i) => i.kind === kind && i.id === id) ? cur.filter((i) => !(i.kind === kind && i.id === id)) : [...cur, { kind, id }]));

  function save() {
    start(async () => {
      setError(null);
      const res = await savePackAction(pack?.id ?? null, { name, description, items });
      if (!res.ok) return setError(res.error);
      router.refresh();
      onDone();
    });
  }

  return (
    <div className="space-y-5 p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Pack name" htmlFor="pack-name">
          <Input id="pack-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Seiran Academy set" />
        </Field>
        <Field label="Pack description" htmlFor="pack-description">
          <Textarea id="pack-description" rows={2} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
      {SECTIONS.map((s) => (
        <section key={s.kind}>
          <h3 className="mb-2 text-sm font-semibold text-ink">
            {s.title} <span className="font-normal text-ink-faint">({items.filter((i) => i.kind === s.kind).length} selected)</span>
          </h3>
          {library[s.kind].length === 0 ? (
            <p className="text-sm text-ink-faint">{s.empty}</p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
              {library[s.kind].map((a) => {
                const on = has(s.kind, a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(s.kind, a.id)}
                    className={cn("relative rounded-xl border p-1.5 text-left text-xs transition", on ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}
                    data-testid="pack-option"
                  >
                    <Thumb asset={a} round={s.kind === "character"} wide />
                    <span className="mt-1 block truncate text-ink">{a.name}</span>
                    {on && (
                      <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-accent text-accent-ink">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ))}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button onClick={save} disabled={pending || !name.trim()}>
          {pending ? "Saving…" : "Save pack"}
        </Button>
      </div>
    </div>
  );
}

function Thumb({ asset, round, wide }: { asset: PackAsset; round?: boolean; wide?: boolean }) {
  const cls = cn("shrink-0 bg-black/30", wide ? "aspect-square w-full" : "h-14 w-14", round ? "rounded-full" : "rounded-lg");
  return (
    <AssetImage
      src={asset.thumb}
      alt={asset.name}
      className={cls}
      fallback={<span className={cn(cls, "grid place-items-center font-display text-ink-muted")}>{asset.name.slice(0, 1)}</span>}
    />
  );
}
