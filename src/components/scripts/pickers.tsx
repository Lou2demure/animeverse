"use client";

import { useState } from "react";
import { Check, ExternalLink, ImageOff, Upload, UserRound } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { assetKeyLabel } from "@/lib/data/asset-schemas";
import type { CompiledBlock } from "@/lib/scripts/compile";
import { defaultImage } from "@/lib/scripts/compile";
import type { BackgroundRef, OnScreenCharacter } from "@/lib/scripts/format";
import { cn } from "@/lib/utils/cn";
import type { CatalogImage, VisualCatalog } from "@/lib/visuals/catalog";
import { MAX_ON_STAGE } from "@/lib/visuals/resolve";

type CatalogCharacter = VisualCatalog["characters"][number];

/** What an image is called in the pickers: its expression, pose and outfit, else the creator's label (often just the file name). */
export function imageLabel(img: CatalogImage): string {
  const parts = [img.expression, img.pose, img.outfit].filter((x): x is string => !!x).map(assetKeyLabel);
  const text = parts.join(", ") || (img.category === "main" ? "main portrait" : img.label ? img.label : img.category === "other" ? "image" : img.category.replace("_", " "));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Portrait({ src, name, className }: { src: string | null | undefined; name: string; className?: string }) {
  return (
    <AssetImage
      src={src}
      alt=""
      className={cn("shrink-0 object-top", className)}
      fallback={
        <span className={cn("grid shrink-0 place-items-center bg-gradient-to-br from-violet to-accent font-display text-white", className)} aria-hidden>
          {name.slice(0, 1) || <UserRound className="h-4 w-4" />}
        </span>
      }
    />
  );
}

/** The character's uploaded images side by side; "Default" follows their main image. */
export function ImageStrip({ character, value, onChange }: { character: CatalogCharacter; value: string | undefined; onChange: (imageId: string | undefined) => void }) {
  const main = defaultImage(character.images);
  if (!character.images.length) {
    return (
      <p className="text-xs text-ink-muted">
        {character.name} has no images yet.{" "}
        <a href={`/characters/${character.id}`} target="_blank" rel="noreferrer" className="text-accent hover:underline">
          Upload some
        </a>
      </p>
    );
  }
  return (
    <div className="flex gap-2 overflow-x-auto pb-1.5 pt-0.5" role="radiogroup" aria-label={`${character.name}'s expression or pose`} data-testid="image-strip">
      <ImageOption label="Default" src={main?.thumb} selected={!value} onClick={() => onChange(undefined)} />
      {character.images.map((img) => (
        <ImageOption key={img.id} label={imageLabel(img)} src={img.thumb} selected={value === img.id} onClick={() => onChange(img.id)} />
      ))}
    </div>
  );
}

function ImageOption({ label, src, selected, onClick }: { label: string; src: string | null | undefined; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onClick={onClick}
      className={cn("w-[4.5rem] shrink-0 rounded-xl border p-1 text-center transition", selected ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}
    >
      <AssetImage src={src} alt="" className="h-16 w-full rounded-lg bg-line/40 object-top" fallback={<span className="grid h-16 w-full place-items-center rounded-lg bg-line/40 text-ink-faint"><ImageOff className="h-4 w-4" /></span>} />
      <span className={cn("mt-1 block truncate text-[11px]", selected ? "text-accent" : "text-ink-muted")}>{label}</span>
    </button>
  );
}

function Tile({ name, note, src, selected, onClick }: { name: string; note?: string; src: string | null; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn("group overflow-hidden rounded-xl border text-left transition", selected ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-line-strong")}
    >
      <span className="relative block aspect-video bg-gradient-to-br from-violet/40 to-accent/30">
        <AssetImage src={src} alt="" className="absolute inset-0 h-full w-full" fallback={<span />} />
        {selected && (
          <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-accent-ink">
            <Check className="h-3.5 w-3.5" />
          </span>
        )}
      </span>
      <span className="block px-2.5 py-2">
        <span className="block truncate text-sm text-ink">{name}</span>
        {note && <span className="block truncate text-[11px] text-ink-faint">{note}</span>}
      </span>
    </button>
  );
}

/** An older story's places, and every background in the user's library. */
export function BackgroundPicker({
  open,
  onClose,
  catalog,
  value,
  clearLabel,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  catalog: VisualCatalog;
  value: BackgroundRef | undefined;
  /** What "no choice" means here. */
  clearLabel: string;
  onPick: (ref: BackgroundRef | undefined) => void;
}) {
  const bg = new Map(catalog.backgrounds.map((b) => [b.id, b]));
  const pick = (ref: BackgroundRef | undefined) => {
    onPick(ref);
    onClose();
  };
  const is = (kind: BackgroundRef["kind"], id: string) => value?.kind === kind && value.id === id;
  return (
    <Modal open={open} onClose={onClose} title="Choose a background">
      <div className="grid gap-6 p-5" data-testid="background-picker">
        <Button variant={value ? "secondary" : "primary"} size="sm" className="justify-self-start" onClick={() => pick(undefined)}>
          {clearLabel}
        </Button>
        {catalog.locations.length > 0 && (
          <section>
            <h3 className="mb-1 text-sm font-medium text-ink">Places in this story</h3>
            <p className="mb-3 text-xs text-ink-muted">From when this story was started. A place brings its own music and sounds.</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {catalog.locations.map((l) => (
                <Tile
                  key={l.id}
                  name={l.name}
                  note={l.backgroundId && bg.has(l.backgroundId) ? undefined : "No background image yet"}
                  src={l.backgroundId ? (bg.get(l.backgroundId)?.thumb ?? null) : null}
                  selected={is("location", l.id)}
                  onClick={() => pick({ kind: "location", id: l.id })}
                />
              ))}
            </div>
          </section>
        )}
        <section>
          <h3 className="mb-3 text-sm font-medium text-ink">Your backgrounds</h3>
          {catalog.backgrounds.length ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {catalog.backgrounds.map((b) => (
                <Tile key={b.id} name={b.name} src={b.thumb} selected={is("background", b.id)} onClick={() => pick({ kind: "background", id: b.id })} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-ink-muted">You haven&rsquo;t uploaded any backgrounds yet.</p>
          )}
          <NewTabLink href="/assets">Upload backgrounds</NewTabLink>
        </section>
      </div>
    </Modal>
  );
}

/**
 * Picks one of the user's illustrations, to place on the scene (where it can
 * be moved and resized), to fill the whole screen, or either.
 */
export function IllustrationPicker({
  open,
  onClose,
  catalog,
  fullScreen,
  onPlace,
  onUpload,
  title = "Add an illustration",
}: {
  open: boolean;
  onClose: () => void;
  catalog: VisualCatalog;
  /** Offers "fill the whole screen" too: the one chosen now, and how to change it. */
  fullScreen?: { value: string | undefined; onPick: (id: string | undefined) => void };
  onPlace: (id: string) => void;
  /** Choosing a file from here instead. */
  onUpload?: () => void;
  title?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {open && <IllustrationForm catalog={catalog} fullScreen={fullScreen} onPlace={onPlace} onUpload={onUpload} onClose={onClose} />}
    </Modal>
  );
}

function IllustrationForm({ catalog, fullScreen, onPlace, onUpload, onClose }: Omit<React.ComponentProps<typeof IllustrationPicker>, "open" | "title">) {
  const library = catalog.illustrations.filter((i) => i.inLibrary !== false);
  const used = catalog.illustrations.filter((i) => i.inLibrary === false);
  const tiles = (list: typeof library) => (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {list.map((i) => (
        <Tile
          key={i.id}
          name={i.name}
          src={i.thumb}
          selected={fill && fullScreen?.value === i.id}
          onClick={() => {
            if (fill && fullScreen) fullScreen.onPick(i.id);
            else onPlace(i.id);
            onClose();
          }}
        />
      ))}
    </div>
  );
  const [fill, setFill] = useState(!!fullScreen?.value);
  const modes = [
    { fill: false, label: "On the scene", hint: "Next to the characters. Drag it anywhere and resize it on the preview." },
    { fill: true, label: "Full screen", hint: "Covers the whole scene while this block is on screen." },
  ];
  return (
    <div className="grid gap-4 p-5" data-testid="illustration-picker">
      {fullScreen && (
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How to show it">
          {modes.map((m) => (
            <button
              key={m.label}
              type="button"
              role="radio"
              aria-checked={fill === m.fill}
              onClick={() => setFill(m.fill)}
              className={cn("rounded-xl border px-3.5 py-2.5 text-left transition", fill === m.fill ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}
            >
              <span className="block text-sm font-medium text-ink">{m.label}</span>
              <span className="block text-xs text-ink-muted">{m.hint}</span>
            </button>
          ))}
        </div>
      )}
      {fullScreen?.value && (
        <Button
          variant="secondary"
          size="sm"
          className="justify-self-start"
          onClick={() => {
            fullScreen.onPick(undefined);
            onClose();
          }}
        >
          No full-screen illustration
        </Button>
      )}
      {onUpload && (
        <Button
          size="sm"
          className="justify-self-start"
          icon={<Upload className="h-4 w-4" />}
          onClick={() => {
            onUpload();
            onClose();
          }}
        >
          Upload image
        </Button>
      )}
      {used.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-medium text-ink">Used in this story</h3>
          {tiles(used)}
        </section>
      )}
      <section>
        {used.length > 0 && <h3 className="mb-3 text-sm font-medium text-ink">Your library</h3>}
        {library.length ? tiles(library) : <p className="text-sm text-ink-muted">Your library has no illustrations yet.</p>}
      </section>
      <NewTabLink href="/assets?tab=illustrations">Manage your illustrations</NewTabLink>
    </div>
  );
}

/** Who is on screen from a block on, and how they look. Where they stand is set on the scene preview. */
export function OnScreenPicker({
  open,
  onClose,
  characters,
  current,
  value,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  characters: CatalogCharacter[];
  /** The stage as it is now, to start from. */
  current: CompiledBlock | undefined;
  value: OnScreenCharacter[] | undefined;
  onPick: (list: OnScreenCharacter[] | undefined) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Who is on screen">
      {open && <OnScreenForm characters={characters} initial={value ?? fromStage(current)} explicit={!!value} onDone={(v) => (onPick(v), onClose())} />}
    </Modal>
  );
}

function fromStage(current: CompiledBlock | undefined): OnScreenCharacter[] {
  return (current?.stage.characters ?? []).map((c) => ({ characterId: c.characterId, ...(c.image ? { imageId: c.image.id } : {}) }));
}

function OnScreenForm({
  characters,
  initial,
  explicit,
  onDone,
}: {
  characters: CatalogCharacter[];
  initial: OnScreenCharacter[];
  explicit: boolean;
  onDone: (list: OnScreenCharacter[] | undefined) => void;
}) {
  const [list, setList] = useState(() => initial.filter((c) => characters.some((x) => x.id === c.characterId)));
  const full = list.length >= MAX_ON_STAGE;
  const patch = (id: string, p: Partial<OnScreenCharacter>) =>
    setList((l) => l.map((c) => (c.characterId === id ? (Object.fromEntries(Object.entries({ ...c, ...p }).filter(([, v]) => v !== undefined)) as OnScreenCharacter) : c)));
  return (
    <div className="grid gap-4 p-5" data-testid="on-screen-picker">
      <p className="text-sm text-ink-muted">
        Characters appear by themselves when they first speak in a scene. Choose here to bring someone in early, send them away, or change how they look while someone else talks. It lasts
        until the scene ends or you change it again. Up to {MAX_ON_STAGE} fit. To move or resize someone, drag them on the scene preview.
      </p>
      <ul className="grid gap-3">
        {characters.map((c) => {
          const on = list.find((x) => x.characterId === c.id);
          return (
            <li key={c.id} className={cn("grid gap-3 rounded-xl border p-3", on ? "border-accent/50 bg-accent-soft/40" : "border-line")}>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm text-ink">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--accent)]"
                    checked={!!on}
                    disabled={!on && full}
                    onChange={(e) => setList((l) => (e.target.checked ? [...l, { characterId: c.id }] : l.filter((x) => x.characterId !== c.id)))}
                  />
                  <Portrait src={(c.images.find((i) => i.id === on?.imageId) ?? defaultImage(c.images))?.thumb} name={c.name} className="h-10 w-10 rounded-full" />
                  <span className="truncate">{c.name}</span>
                </label>
              </div>
              {on && <ImageStrip character={c} value={on.imageId} onChange={(imageId) => patch(c.id, { imageId })} />}
            </li>
          );
        })}
      </ul>
      <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap justify-end gap-2 border-t border-line bg-surface-strong px-5 py-3">
        {explicit && (
          <Button variant="ghost" size="sm" onClick={() => onDone(undefined)}>
            Back to automatic
          </Button>
        )}
        <Button size="sm" onClick={() => onDone(list)}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Opens a page of the app in a new tab, so the script stays open. New art shows up on return. */
export function NewTabLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-xs text-accent hover:underline">
      {children} <ExternalLink className="h-3 w-3" aria-label="(opens in a new tab)" />
    </a>
  );
}
