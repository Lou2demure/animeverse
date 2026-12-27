"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BringToFront, Check, Copy, ImagePlus, Lock, LockOpen, Maximize2, Minus, Move, Plus, RefreshCw, RotateCcw, SendToBack, Trash2 } from "lucide-react";
import { StageFrame } from "@/components/scene/stage-frame";
import { Button } from "@/components/ui/button";
import {
  addPicture,
  boxOfPlacement,
  copyArrangement,
  finalLayout,
  findPicture,
  isArranged,
  moveBox,
  pictureGeometry,
  PICTURE_HEIGHT,
  placeCharacter,
  placeForWholeScene,
  placementOfBox,
  placementSource,
  removePicture,
  resetCharacter,
  resizeBox,
  roomForPicture,
  scaleBox,
  setPictureSpan,
  SPRITE_HEIGHT,
  updatePicture,
  widthOf,
  type Box,
  type Corner,
  type PictureSpan,
} from "@/lib/scripts/arrange";
import type { CompiledBlock } from "@/lib/scripts/compile";
import { MAX_PICTURES, newPicture, type ScriptScene } from "@/lib/scripts/format";
import { cn } from "@/lib/utils/cn";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { placeExactly } from "@/lib/visuals/display";
import { IllustrationPicker } from "./pickers";

const CORNERS: (Corner & { name: string; cursor: string })[] = [
  { x: -1, y: -1, name: "top-left", cursor: "cursor-nwse-resize" },
  { x: 1, y: -1, name: "top-right", cursor: "cursor-nesw-resize" },
  { x: -1, y: 1, name: "bottom-left", cursor: "cursor-nesw-resize" },
  { x: 1, y: 1, name: "bottom-right", cursor: "cursor-nwse-resize" },
];
/** Pixels the pointer has to travel before a press becomes a drag. */
const DRAG_FROM = 3;
const SIZE_STEP = 1.08;
/** Shape of the name card shown for a character without artwork. */
const NO_ART_ASPECT = 0.33;

type Item = { key: string; id: string; kind: "character" | "picture"; name: string; box: Box; stretched: boolean; layer: number };
/** What is being dragged, or was just dropped and isn't in the compiled scene yet (`until`: the scene it was dropped on). */
type Draft = { key: string; box: Box; until: CompiledBlock | null };
type Gesture = { item: Item; corner: Corner | null; x: number; y: number; width: number; height: number; box: Box; moved: boolean; wasSelected: boolean; tapOnly: boolean };

type Props = {
  /** The block on screen, as the player would draw it. */
  block: CompiledBlock;
  blockNumber: number;
  scene: ScriptScene;
  /** The scene before this one, to copy its arrangement from. */
  previous: { name: string; scene: ScriptScene } | null;
  catalog: VisualCatalog;
  /** Changes the scene. With a message, the change can be undone from a notice. */
  onEdit: (change: (s: ScriptScene) => ScriptScene, undoLabel?: string) => void;
};

/**
 * The scene preview you can arrange by hand: click a character or an
 * illustration, drag it anywhere, pull a corner to resize it. Drawn with the
 * same renderer as the player, so it shows exactly what readers will see.
 */
export function SceneArranger(props: Props) {
  const [large, setLarge] = useState(false);
  return (
    <>
      <Arranger {...props} onEnlarge={() => setLarge(true)} />
      {large && <LargeView {...props} onClose={() => setLarge(false)} />}
    </>
  );
}

function LargeView({ onClose, ...props }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.body.style.overflow;
    const focused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    return () => {
      document.body.style.overflow = before;
      focused?.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="Arrange the scene"
      tabIndex={-1}
      onKeyDown={(e) => {
        // Escape inside a picker closes only the picker; on a selected item it only deselects.
        if (e.key === "Escape" && !e.defaultPrevented && !(e.target as HTMLElement).closest("dialog")) onClose();
      }}
      className="fixed inset-0 z-50 overflow-y-auto bg-bg px-4 py-4 focus:outline-none sm:px-8"
      data-testid="arranger-large"
    >
      <div className="mx-auto w-[min(100%,calc((100dvh-15rem)*16/9))] min-w-0 max-sm:w-full">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-ink">Arrange the scene</h2>
          <Button size="sm" icon={<Check className="h-4 w-4" />} onClick={onClose}>
            Done
          </Button>
        </div>
        <Arranger {...props} />
      </div>
    </div>,
    document.body,
  );
}

function Arranger({ block, blockNumber, scene, previous, catalog, onEdit, onEnlarge }: Props & { onEnlarge?: () => void }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState<"add" | "replace" | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const stage = useRef<HTMLDivElement>(null);

  const { characters, pictures = [], illustration } = block.stage;
  const speakerId = block.line.kind === "dialogue" ? block.line.speakerId : null;
  const aspects = useAspects([...characters.map((c) => c.image?.src), ...pictures.map((p) => p.src)]);

  const active = draft && (!draft.until || draft.until === block) ? draft : null;
  const boxFor = (key: string, box: Box) => (active?.key === key ? active.box : box);
  const items: Item[] = [
    ...characters.map((c): Item => {
      const key = `character:${c.characterId}`;
      const aspect = c.image ? (aspects[c.image.src] ?? 0.5) : NO_ART_ASPECT;
      return { key, id: c.characterId, kind: "character", name: c.name, box: boxFor(key, boxOfPlacement(c.placement, aspect)), stretched: false, layer: c.characterId === speakerId ? 3 : 2 };
    }),
    ...pictures.map((p): Item => {
      const key = `picture:${p.id}`;
      const box = { cx: p.x, cy: p.y, h: p.height, aspect: p.ratio ?? aspects[p.src] ?? 1 };
      return { key, id: p.id, kind: "picture", name: p.name, box: boxFor(key, box), stretched: p.ratio !== null, layer: p.behind ? 1 : 4 };
    }),
  ];
  const selected = illustration ? null : (items.find((i) => i.key === selectedKey) ?? null);
  const boxOf = new Map(items.map((i) => [i.key, i.box]));

  // ---- writing a change ----------------------------------------------------
  const limitsOf = (item: Item) => (item.kind === "character" ? SPRITE_HEIGHT : PICTURE_HEIGHT);
  const commit = (item: Item, box: Box) => {
    // Keep showing it here until the script with the change has been drawn.
    setDraft({ key: item.key, box, until: block });
    if (item.kind === "character") onEdit((s) => placeCharacter(s, item.id, placementOfBox(box), placementSource(s, block.blockId, item.id)));
    else onEdit((s) => updatePicture(s, item.id, pictureGeometry(box, item.stretched)));
  };
  const resizeBy = (item: Item, factor: number) => commit(item, scaleBox(item.box, factor, limitsOf(item), item.kind === "character" ? "feet" : "centre"));
  const remove = (item: Item) => onEdit((s) => removePicture(s, item.id), `${item.name} removed from the scene.`);

  // ---- pointer: mouse, pen and touch -----------------------------------------
  const focusItem = (key: string) => stage.current?.querySelector<HTMLElement>(`[data-item="${key}"]`)?.focus({ preventScroll: true });

  const press = (e: React.PointerEvent, item: Item, corner: Corner | null) => {
    if (e.button !== 0 || !e.isPrimary || !stage.current) return;
    e.stopPropagation();
    const wasSelected = selected?.key === item.key;
    // On a touch screen the first tap selects, so swiping over the preview still scrolls the page.
    const tapOnly = e.pointerType === "touch" && !wasSelected;
    const { width, height } = stage.current.getBoundingClientRect();
    gesture.current = { item, corner, x: e.clientX, y: e.clientY, width, height, box: item.box, moved: false, wasSelected, tapOnly };
    if (tapOnly) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setSelectedKey(item.key);
  };

  const drag = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !e.isPrimary) return;
    const [px, py] = [e.clientX - g.x, e.clientY - g.y];
    if (!g.moved && Math.hypot(px, py) < DRAG_FROM) return;
    g.moved = true;
    if (g.tapOnly) return;
    const [dx, dy] = [(px / g.width) * 100, (py / g.height) * 100];
    g.box = g.corner ? resizeBox(g.item.box, g.corner, dx, dy, limitsOf(g.item), g.item.stretched) : moveBox(g.item.box, dx, dy);
    setDraft({ key: g.item.key, box: g.box, until: null });
  };

  const drop = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !e.isPrimary) return;
    gesture.current = null;
    if (g.moved) {
      if (!g.tapOnly) commit(g.item, g.box);
      return;
    }
    if (g.corner) return;
    if (!g.wasSelected) return focusItem(g.item.key);
    // Clicking what is already selected picks what lies underneath it.
    const rect = stage.current!.getBoundingClientRect();
    const [x, y] = [((e.clientX - rect.left) / rect.width) * 100, ((e.clientY - rect.top) / rect.height) * 100];
    const here = items.filter(({ box }) => Math.abs(x - box.cx) <= widthOf(box) / 2 && Math.abs(y - box.cy) <= box.h / 2).sort((a, b) => b.layer - a.layer);
    const next = here[(here.findIndex((i) => i.key === g.item.key) + 1) % here.length];
    if (next) focusItem(next.key);
  };

  const cancel = () => {
    gesture.current = null;
    setDraft((d) => (d?.until ? d : null));
  };

  const onItemKey = (e: React.KeyboardEvent, item: Item) => {
    const step = e.shiftKey ? 5 : 0.5;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (by[e.key]) commit(item, moveBox(item.box, ...by[e.key]));
    else if (e.key === "+" || e.key === "=") resizeBy(item, SIZE_STEP);
    else if (e.key === "-" || e.key === "_") resizeBy(item, 1 / SIZE_STEP);
    else if ((e.key === "Delete" || e.key === "Backspace") && item.kind === "picture") remove(item);
    else if (e.key === "Escape") {
      setSelectedKey(null);
      (e.currentTarget as HTMLElement).blur();
    } else return;
    e.preventDefault();
  };

  // ---- illustrations -------------------------------------------------------
  const place = (illustrationId: string) => {
    if (picking === "replace" && selected?.kind === "picture") {
      onEdit((s) => updatePicture(s, selected.id, { illustrationId, ratio: undefined }));
      return;
    }
    const p = newPicture(illustrationId);
    onEdit((s) => addPicture(s, p, "scene", block.blockId));
    setSelectedKey(`picture:${p.id}`);
  };
  /** Turns the block's full-screen illustration into one that can be moved. */
  const makeMovable = () => {
    if (!illustration) return;
    const p = { ...newPicture(illustration.id), height: 70 };
    onEdit(
      (s) =>
        addPicture(
          {
            ...s,
            blocks: s.blocks.map((b) => {
              if (b.id !== block.blockId) return b;
              const { illustrationId: _i, ...rest } = b;
              void _i;
              return rest;
            }),
          },
          p,
          "block",
          block.blockId,
        ),
      `${illustration.name} can now be moved and resized.`,
    );
    setSelectedKey(`picture:${p.id}`);
  };
  const home = selected?.kind === "picture" ? findPicture(scene, selected.id) : null;
  const canCopy = !!previous && Object.keys(finalLayout(previous.scene)).length > 0;

  return (
    <div className="grid min-w-0 gap-3" data-testid="arranger">
      <div className="relative">
        <StageFrame
          background={block.stage.background.src}
          sprites={characters.map((c) => {
            const box = active?.key === `character:${c.characterId}` ? active.box : null;
            return {
              key: c.characterId,
              name: c.name,
              src: c.image?.src ?? null,
              hasAlpha: c.image?.hasAlpha,
              placement: box ? placeExactly(placementOfBox(box)) : c.placement,
              front: c.characterId === speakerId,
            };
          })}
          pictures={pictures.map((p) => {
            const box = boxOf.get(`picture:${p.id}`)!;
            return { ...p, x: box.cx, y: box.cy, height: box.h, ratio: p.ratio === null ? null : box.aspect };
          })}
          still={!!active}
          illustration={illustration?.src}
          kind={block.line.kind === "narration" ? "narration" : "dialogue"}
          speaker={block.line.speakerName ?? undefined}
          nameColor={block.look.nameColor}
          theme={block.look.theme}
          line={block.line.content || "…"}
        />

        {/* Everything that can be grabbed, over the drawing and its dialogue box. */}
        {!illustration && (
          <div
            ref={stage}
            className="absolute inset-x-0 top-0 z-20 aspect-video"
            onPointerDown={() => setSelectedKey(null)}
            onPointerMove={drag}
            onPointerUp={drop}
            onPointerCancel={cancel}
            data-testid="arrange-surface"
          >
            {/* clip, not hidden: focusing something that reaches past the edge must not scroll this layer */}
            <div className="absolute inset-0 overflow-clip rounded-2xl">
              {items.map((item) => {
                const on = selected?.key === item.key;
                return (
                  <div
                    key={item.key}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    aria-label={`${item.name}. Drag to move. Arrow keys move, plus and minus resize.`}
                    data-item={item.key}
                    data-testid="arrange-item"
                    data-name={item.name}
                    onPointerDown={(e) => press(e, item, null)}
                    onFocus={() => setSelectedKey(item.key)}
                    onKeyDown={(e) => onItemKey(e, item)}
                    className={cn(
                      "absolute -translate-x-1/2 -translate-y-1/2 rounded-md outline-none transition-shadow",
                      on ? "cursor-move touch-none shadow-[inset_0_0_0_2px_var(--accent),inset_0_0_0_3px_rgb(255_255_255/0.75)]" : "cursor-grab touch-pan-y hover:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.7)]",
                    )}
                    style={{ left: `${item.box.cx}%`, top: `${item.box.cy}%`, width: `${widthOf(item.box)}%`, height: `${item.box.h}%`, zIndex: on ? 9 : item.layer }}
                  />
                );
              })}
            </div>
            {selected &&
              CORNERS.map((c) => (
                <span
                  key={c.name}
                  data-testid={`resize-${c.name}`}
                  title="Drag to resize"
                  onPointerDown={(e) => press(e, selected, c)}
                  className={cn("absolute z-10 grid h-9 w-9 touch-none place-items-center sm:h-7 sm:w-7", c.cursor)}
                  // Corners outside the scene keep their handle at its edge, so big artwork can always be made smaller.
                  style={{
                    left: `${edge(selected.box.cx + (c.x * widthOf(selected.box)) / 2)}%`,
                    top: `${edge(selected.box.cy + (c.y * selected.box.h) / 2)}%`,
                    transform: `translate(calc(-50% + ${c.x * 3}px), calc(-50% + ${c.y * 3}px))`,
                  }}
                >
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-accent bg-white shadow-md" />
                </span>
              ))}
          </div>
        )}
        {illustration && (
          <div className="absolute inset-x-0 top-3 z-20 flex justify-center">
            <Button size="sm" variant="secondary" icon={<Move className="h-3.5 w-3.5" />} onClick={makeMovable}>
              Make it movable
            </Button>
          </div>
        )}
      </div>

      {selected ? (
        <div className="grid gap-2 rounded-2xl border border-accent/40 bg-accent-soft/40 p-2.5" data-testid="arrange-toolbar">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="min-w-0 flex-1 truncate pl-1 text-sm font-medium text-ink">{selected.name}</p>
            <Tool label="Smaller" onClick={() => resizeBy(selected, 1 / SIZE_STEP)}>
              <Minus className="h-4 w-4" />
            </Tool>
            <span className="w-11 text-center text-xs tabular-nums text-ink-muted" title="Height, compared to the scene" data-testid="arrange-size">
              {Math.round(selected.box.h)}%
            </span>
            <Tool label="Larger" onClick={() => resizeBy(selected, SIZE_STEP)}>
              <Plus className="h-4 w-4" />
            </Tool>
            {selected.kind === "character" ? (
              <Tool
                label="Reset position and size"
                disabled={!isArranged(scene, selected.id)}
                onClick={() => onEdit((s) => resetCharacter(s, selected.id), `${selected.name} is back at the default position and size.`)}
              >
                <RotateCcw className="h-4 w-4" />
              </Tool>
            ) : (
              home && (
                <>
                  <Tool label="Reset position and size" onClick={() => onEdit((s) => updatePicture(s, selected.id, { x: 50, y: 40, height: 50, ratio: undefined }), `${selected.name} is back at the default position and size.`)}>
                    <RotateCcw className="h-4 w-4" />
                  </Tool>
                  <Tool label={home.picture.behind ? "Bring in front of the characters" : "Send behind the characters"} onClick={() => onEdit((s) => updatePicture(s, selected.id, { behind: !home.picture.behind }))}>
                    {home.picture.behind ? <BringToFront className="h-4 w-4" /> : <SendToBack className="h-4 w-4" />}
                  </Tool>
                  <Tool
                    label={selected.stretched ? "Restore the original proportions" : "Unlock proportions (allows stretching)"}
                    onClick={() => onEdit((s) => updatePicture(s, selected.id, { ratio: selected.stretched ? undefined : pictureGeometry(selected.box, true).ratio }))}
                  >
                    {selected.stretched ? <LockOpen className="h-4 w-4 text-gold" /> : <Lock className="h-4 w-4" />}
                  </Tool>
                  <Tool label="Replace the illustration" onClick={() => setPicking("replace")}>
                    <RefreshCw className="h-4 w-4" />
                  </Tool>
                  <Tool label="Remove the illustration" onClick={() => remove(selected)}>
                    <Trash2 className="h-4 w-4" />
                  </Tool>
                </>
              )
            )}
          </div>
          {selected.kind === "character" ? (
            <CharacterSpan item={selected} scene={scene} blockId={block.blockId} blockNumber={blockNumber} onEdit={onEdit} />
          ) : (
            home && (
              <Span
                label={`How long ${selected.name} shows`}
                value={home.span}
                options={[
                  ["scene", "Shows for the whole scene"],
                  ["onward", `Shows from block ${home.blockId ? numberOf(scene, home.blockId) : blockNumber} on`],
                  ["block", `Shows only with block ${home.blockId ? numberOf(scene, home.blockId) : blockNumber}`],
                ]}
                onChange={(v) => onEdit((s) => setPictureSpan(s, selected.id, v as PictureSpan, home.blockId ?? block.blockId))}
              />
            )
          )}
        </div>
      ) : (
        !illustration && (
          <p className="flex items-center gap-1.5 text-xs text-ink-muted">
            <Move className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
            {items.length ? "Select a character or illustration, then drag it to move it or pull a corner to resize it." : "Characters show up here once they speak, ready to be moved."}
          </p>
        )
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {!illustration &&
          items.map((i) => (
            <button
              key={i.key}
              type="button"
              aria-pressed={selected?.key === i.key}
              onClick={() => setSelectedKey(selected?.key === i.key ? null : i.key)}
              className={cn("max-w-[9rem] truncate rounded-full border px-3 py-1 text-xs transition", selected?.key === i.key ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-muted hover:border-line-strong hover:text-ink")}
            >
              {i.name}
            </button>
          ))}
        <div className="ml-auto flex items-center">
        {previous && canCopy && (
          <Tool label={`Use the places from ${previous.name}`} onClick={() => onEdit((s) => copyArrangement(s, previous.scene), `Characters stand where ${previous.name} ends.`)}>
            <Copy className="h-4 w-4" />
          </Tool>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="px-2.5"
          icon={<ImagePlus className="h-4 w-4" />}
          disabled={!roomForPicture(scene, "scene", block.blockId)}
          title={roomForPicture(scene, "scene", block.blockId) ? undefined : `A scene can hold ${MAX_PICTURES} illustrations`}
          onClick={() => setPicking("add")}
        >
          Add illustration
        </Button>
        {onEnlarge && (
          <Tool label="Arrange in a larger view" onClick={onEnlarge}>
            <Maximize2 className="h-4 w-4" />
          </Tool>
        )}
        </div>
      </div>

      <IllustrationPicker open={picking !== null} onClose={() => setPicking(null)} catalog={catalog} onPlace={place} />
    </div>
  );
}

const edge = (pct: number) => Math.min(100, Math.max(0, pct));
const numberOf = (scene: ScriptScene, blockId: string) => scene.blocks.findIndex((b) => b.id === blockId) + 1;

/** Whether a character's place counts for the whole scene, or from a block on (so they can move during a scene). */
function CharacterSpan({ item, scene, blockId, blockNumber, onEdit }: { item: Item; scene: ScriptScene; blockId: string; blockNumber: number; onEdit: Props["onEdit"] }) {
  const source = placementSource(scene, blockId, item.id);
  const here = source.kind === "block" && source.blockId === blockId;
  const options: [string, string][] = [["scene", "Place for the whole scene"]];
  if (source.kind === "block" && !here) options.push(["earlier", `Place from block ${numberOf(scene, source.blockId)} on`]);
  options.push(["here", here ? `Place from block ${blockNumber} on` : `Move from block ${blockNumber} on`]);
  return (
    <Span
      label={`Where ${item.name}'s place counts`}
      value={source.kind === "scene" ? "scene" : here ? "here" : "earlier"}
      options={options}
      onChange={(v) => {
        const p = placementOfBox(item.box);
        if (v === "here") onEdit((s) => placeCharacter(s, item.id, p, { kind: "block", blockId }));
        if (v === "scene") onEdit((s) => placeForWholeScene(s, item.id, p), `${item.name} stands here for the whole scene.`);
      }}
    />
  );
}

function Span({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full cursor-pointer rounded-lg border border-line bg-bg-elevated/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

function Tool({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-9 w-9 place-items-center rounded-lg text-ink-muted transition hover:bg-line hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent sm:h-8 sm:w-8"
    >
      {children}
    </button>
  );
}

/** Width ÷ height of each picture, once the browser has it. */
function useAspects(srcs: (string | undefined)[]): Record<string, number> {
  const [known, setKnown] = useState<Record<string, number>>({});
  const list = [...new Set(srcs.filter((s): s is string => !!s))].sort().join("\n");
  const wanted = useMemo(() => (list ? list.split("\n") : []), [list]);
  useEffect(() => {
    let live = true;
    for (const src of wanted) {
      const img = new Image();
      img.onload = () => {
        if (live && img.naturalHeight) setKnown((k) => (k[src] ? k : { ...k, [src]: img.naturalWidth / img.naturalHeight }));
      };
      img.src = src;
    }
    return () => {
      live = false;
    };
  }, [wanted]);
  return known;
}
