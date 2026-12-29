"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowDownToLine, ArrowUpToLine, BookmarkCheck, BookmarkPlus, Check, ChevronLeft, ChevronRight, ClipboardPaste, CopyPlus, Eye, EyeOff, Images, Loader2, Lock, LockOpen, Maximize2, Minus, Move, Play, Plus, RefreshCw, RotateCcw, RotateCw, Trash2, Upload, Users, X } from "lucide-react";
import { StageFrame } from "@/components/scene/stage-frame";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { pickFiles } from "@/lib/assets/client-upload";
import { filesFromTransfer, hasOnlyLinkOrHtml, hasPlainText, isEditableTarget } from "@/lib/assets/image-import";
import {
  addPicture,
  angleTo,
  boxOfPlacement,
  bringBack,
  copyArrangement,
  covers,
  duplicatePicture,
  finalLayout,
  findPicture,
  isArranged,
  moveBox,
  moveLayer,
  pictureGeometry,
  pictureOfCharacter,
  PICTURE_HEIGHT,
  placeCharacter,
  placeForWholeScene,
  placementOfBox,
  placementSource,
  pointOn,
  removePicture,
  resetCharacter,
  resizeBox,
  roomForPicture,
  scaleBox,
  setCharacterImage,
  setPictureSpan,
  SPRITE_HEIGHT,
  startFor,
  takeOffScreen,
  turnBox,
  updatePicture,
  widthOf,
  withOnScreen,
  type Box,
  type Corner,
  type PictureSpan,
} from "@/lib/scripts/arrange";
import { defaultImage, type CompiledBlock } from "@/lib/scripts/compile";
import { MAX_PICTURES, newPicture, type ScriptScene } from "@/lib/scripts/format";
import { cn } from "@/lib/utils/cn";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { placeExactly } from "@/lib/visuals/display";
import { IllustrationPicker, ImageStrip, OnScreenPicker } from "./pickers";
import type { AddFiles, SceneUpload } from "./use-scene-uploads";

const CORNERS: (Corner & { name: string; /** Direction it is pulled in, in degrees. */ angle: number })[] = [
  { x: -1, y: -1, name: "top-left", angle: 45 },
  { x: 1, y: -1, name: "top-right", angle: 135 },
  { x: -1, y: 1, name: "bottom-left", angle: 135 },
  { x: 1, y: 1, name: "bottom-right", angle: 45 },
];
const CURSORS = ["cursor-ew-resize", "cursor-nwse-resize", "cursor-ns-resize", "cursor-nesw-resize"];
const cursorAt = (angle: number) => CURSORS[((Math.round(angle / 45) % 4) + 4) % 4];
/** Pixels the pointer has to travel before a press becomes a drag. */
const DRAG_FROM = 3;
const SIZE_STEP = 1.08;
const TURN_STEP = 15;
/** The canvases on the page, last opened last: a pasted image goes to the last one that can be seen. */
const canvases: { visible: () => boolean }[] = [];
/** Shape of the name card shown for a character without artwork. */
const NO_ART_ASPECT = 0.33;

type Item = { key: string; id: string; kind: "character" | "picture"; name: string; box: Box; stretched: boolean; layer: number };
/** What is being dragged, or was just dropped and isn't in the compiled scene yet (`until`: the scene it was dropped on). */
type Draft = { key: string; box: Box; until: CompiledBlock | null };
type Gesture = { item: Item; corner: Corner | null; /** Turning: the angle between the pointer and the object when it was grabbed. */ turn: number | null; x: number; y: number; width: number; height: number; box: Box; moved: boolean; wasSelected: boolean; tapOnly: boolean };

type Props = {
  /** The block on screen, as the player would draw it. In a scene without blocks, the empty scene. */
  block: CompiledBlock;
  /** 0 in a scene without blocks. */
  blockNumber: number;
  scene: ScriptScene;
  /** The scene before this one, to copy its arrangement from. */
  previous: { name: string; scene: ScriptScene } | null;
  catalog: VisualCatalog;
  /** Changes the scene. With a message, the change can be undone from a notice. */
  onEdit: (change: (s: ScriptScene) => ScriptScene, undoLabel?: string) => void;
  /** Images on their way to this scene. */
  uploads: SceneUpload[];
  onAddFiles: AddFiles;
  onRetry: (u: SceneUpload) => void;
  onDismiss: (id: string) => void;
  onSaveToLibrary: (illustrationId: string) => Promise<string | null>;
  /** Something else is open on top, so pasting isn't meant for the scene. */
  busy: boolean;
  /** The reader's text size setting, so the dialogue box is as big as in the player. */
  fontScale: number;
};

/**
 * The scene, full size: the same picture the player shows, with every
 * character and illustration on it ready to be moved. Goes through the scene
 * block by block, so one place is enough to arrange all of it.
 */
export function SceneEditorView({
  sceneName,
  onStep,
  onPlay,
  onClose,
  ...props
}: Props & {
  sceneName: string;
  /** Shows another block of the scene. */
  onStep: (blockId: string) => void;
  onPlay: () => void;
  onClose: () => void;
}) {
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
  // On the window, because focus can be anywhere (a button that was just used may be gone).
  const { busy } = props;
  const latest = useRef({ onClose, busy });
  useEffect(() => {
    latest.current = { onClose, busy };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape inside a picker closes only the picker; with something selected it only deselects.
      if (e.key === "Escape" && !e.defaultPrevented && !latest.current.busy && !(e.target as HTMLElement).closest?.("dialog")) latest.current.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const { scene, blockNumber } = props;
  const step = (by: 1 | -1) => {
    const b = scene.blocks[blockNumber - 1 + by];
    if (b) onStep(b.id);
  };
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label="Scene editor"
      tabIndex={-1}
      className="fixed inset-0 z-50 overflow-y-auto bg-bg px-4 py-3 focus:outline-none sm:px-6"
      data-testid="scene-editor"
    >
      {/* As big as fits with the toolbar in view; on a phone on its side the scene comes first. */}
      <div className="mx-auto w-full min-w-0 sm:w-[min(100%,calc((100dvh-13.5rem)*16/9))] [@media(max-height:500px)]:!w-[min(100%,calc((100dvh-4.5rem)*16/9))]">
        <div className="mb-3 flex items-center gap-1.5 sm:gap-2">
          <h2 className="min-w-0 flex-1 truncate font-display text-lg font-semibold text-ink">{sceneName}</h2>
          <div className="flex items-center text-xs tabular-nums text-ink-muted">
            <Tool label="Previous block" disabled={blockNumber <= 1} onClick={() => step(-1)}>
              <ChevronLeft className="h-4 w-4" />
            </Tool>
            <span data-testid="scene-editor-block">
              {blockNumber ? (
                <>
                  <span className="max-sm:sr-only">Block </span>
                  {blockNumber} of {scene.blocks.length}
                </>
              ) : (
                "No blocks yet"
              )}
            </span>
            <Tool label="Next block" disabled={blockNumber >= scene.blocks.length} onClick={() => step(1)}>
              <ChevronRight className="h-4 w-4" />
            </Tool>
          </div>
          <Tool label="Play from here" disabled={!blockNumber} onClick={onPlay}>
            <Play className="h-4 w-4" />
          </Tool>
          <Button size="sm" icon={<Check className="h-4 w-4" />} onClick={onClose}>
            Done
          </Button>
        </div>
        <SceneArranger {...props} />
      </div>
    </div>,
    document.body,
  );
}

/**
 * The scene as a canvas: click a character or an illustration, drag it
 * anywhere, pull a corner to resize it. Drawn from the same compiled scene
 * and with the same pieces as the player, so it shows what readers will see.
 */
export function SceneArranger({ block, blockNumber, scene, previous, catalog, onEdit, uploads, onAddFiles, onRetry, onDismiss, onSaveToLibrary, busy, fontScale, onEnlarge }: Props & { onEnlarge?: () => void }) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState<"add" | "replace" | "who" | null>(null);
  const roomy = !onEnlarge;
  /** A scene without blocks: only things that show for the whole scene can be on it. */
  const empty = !blockNumber;
  const [showBox, setShowBox] = useState(true);
  const gesture = useRef<Gesture | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { characters, pictures = [], illustration } = block.stage;
  const speakerId = block.line.kind === "dialogue" ? block.line.speakerId : null;
  const aspects = useAspects([...characters.map((c) => c.image?.src), ...pictures.map((p) => p.src)]);

  const active = draft && (!draft.until || draft.until === block) ? draft : null;
  const boxFor = (key: string, box: Box) => (active?.key === key ? active.box : box);
  const items: Item[] = [
    ...characters.map((c): Item => {
      const key = `character:${c.characterId}`;
      const aspect = c.image ? (aspects[c.image.src] ?? 0.5) : NO_ART_ASPECT;
      return { key, id: c.characterId, kind: "character", name: c.name, box: boxFor(key, boxOfPlacement(c.placement, aspect)), stretched: false, layer: c.layer ?? 0 };
    }),
    ...pictures.map((p): Item => {
      const key = `picture:${p.id}`;
      const box = { cx: p.x, cy: p.y, h: p.height, aspect: p.ratio ?? aspects[p.src] ?? 1, ...(p.rotation ? { rotation: p.rotation } : {}) };
      return { key, id: p.id, kind: "picture", name: p.name, box: boxFor(key, box), stretched: p.ratio !== null, layer: p.layer ?? 0 };
    }),
  ];
  const selected = illustration ? null : (items.find((i) => i.key === selectedKey) ?? null);
  const boxOf = new Map(items.map((i) => [i.key, i.box]));
  /** Back to front. */
  const stack = items.toSorted((a, b) => a.layer - b.layer).map((i) => i.id);

  // ---- writing a change ----------------------------------------------------
  const limitsOf = (item: Item) => (item.kind === "character" ? SPRITE_HEIGHT : PICTURE_HEIGHT);
  const commit = (item: Item, box: Box) => {
    // Keep showing it here until the script with the change has been drawn.
    setDraft({ key: item.key, box, until: block });
    if (item.kind === "character") onEdit((s) => placeCharacter(s, item.id, placementOfBox(box), placementSource(s, block.blockId, item.id)));
    else onEdit((s) => updatePicture(s, item.id, pictureGeometry(box, item.stretched)));
  };
  const resizeBy = (item: Item, factor: number) => commit(item, scaleBox(item.box, factor, limitsOf(item), item.kind === "character" ? "feet" : "centre"));
  const turnBy = (item: Item, degrees: number) => commit(item, turnBox(item.box, (item.box.rotation ?? 0) + degrees, 0));
  const isSpeaker = (item: Item) => item.kind === "character" && item.id === speakerId;
  const remove = (item: Item) => {
    if (item.kind === "picture") onEdit((s) => removePicture(s, item.id), `${item.name} removed from the scene.`);
    else onEdit((s) => takeOffScreen(s, block.blockId, item.id), `${item.name} is off screen from block ${blockNumber} on.${isSpeaker(item) ? " Their lines stay." : ""}`);
    setSelectedKey(null);
  };
  const copyRoom = (item: Item) => {
    const from = item.kind === "picture" ? findPicture(scene, item.id) : null;
    return roomForPicture(scene, from?.span ?? "onward", from?.blockId ?? block.blockId);
  };
  const duplicate = (item: Item) => {
    if (!copyRoom(item)) return;
    if (item.kind === "picture") {
      const id = crypto.randomUUID();
      onEdit((s) => duplicatePicture(s, item.id, id));
      setSelectedKey(`picture:${id}`);
      return;
    }
    const image = characters.find((c) => c.characterId === item.id)?.image;
    if (!image) return;
    const p = pictureOfCharacter(item.id, image.id, item.box);
    onEdit((s) => addPicture(s, p, "onward", block.blockId));
    setSelectedKey(`picture:${p.id}`);
  };
  const layer = (item: Item, by: 1 | -1) => onEdit((s) => moveLayer(s, stack, item.id, by));

  // ---- pointer: mouse, pen and touch -----------------------------------------
  const focusItem = (key: string) => stage.current?.querySelector<HTMLElement>(`[data-item="${key}"]`)?.focus({ preventScroll: true });

  const pointAt = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / ((r.width * 9) / 16)) * 100 };
  };

  const press = (e: React.PointerEvent, item: Item, corner: Corner | "turn" | null) => {
    if (e.button !== 0 || !e.isPrimary || !stage.current) return;
    e.stopPropagation();
    const wasSelected = selected?.key === item.key;
    // On a touch screen the first tap selects, so swiping over the preview still scrolls the page.
    const tapOnly = e.pointerType === "touch" && !wasSelected;
    const { width, height } = stage.current.getBoundingClientRect();
    const at = pointAt(e);
    const turn = corner === "turn" ? angleTo(item.box, at.x, at.y) - (item.box.rotation ?? 0) : null;
    gesture.current = { item, corner: corner === "turn" ? null : corner, turn, x: e.clientX, y: e.clientY, width, height, box: item.box, moved: false, wasSelected, tapOnly };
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
    if (g.turn !== null) {
      const at = pointAt(e);
      const angle = angleTo(g.item.box, at.x, at.y) - g.turn;
      // With Shift, in steps
      g.box = e.shiftKey ? turnBox(g.item.box, Math.round(angle / TURN_STEP) * TURN_STEP, 0) : turnBox(g.item.box, angle);
    } else g.box = g.corner ? resizeBox(g.item.box, g.corner, dx, dy, limitsOf(g.item), g.item.stretched) : moveBox(g.item.box, dx, dy);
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
    if (g.corner || g.turn !== null) return;
    if (!g.wasSelected) return focusItem(g.item.key);
    // Clicking what is already selected picks what lies underneath it.
    const { x, y } = pointAt(e);
    const here = items.filter(({ box }) => covers(box, x, y)).sort((a, b) => b.layer - a.layer);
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
    else if (e.key === "Delete" || e.key === "Backspace") remove(item);
    else if (item.kind === "picture" && (e.key === "," || e.key === ".")) turnBy(item, e.key === "," ? -5 : 5);
    else if (e.key === "]") layer(item, 1);
    else if (e.key === "[") layer(item, -1);
    else if (e.key === "Escape") {
      setSelectedKey(null);
      (e.currentTarget as HTMLElement).blur();
    } else return;
    e.preventDefault();
  };

  // ---- illustrations -------------------------------------------------------
  const place = (illustrationId: string) => {
    if (picking === "replace" && selected?.kind === "picture") {
      onEdit((s) => updatePicture(s, selected.id, { illustrationId, characterId: undefined, ratio: undefined }), `${selected.name} was replaced.`);
      return;
    }
    const p = { ...newPicture(illustrationId), ...startFor(catalog.illustrations.find((i) => i.id === illustrationId)?.aspect ?? 1) };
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
  // ---- images from outside: paste, drop, upload ------------------------------
  const room = MAX_PICTURES - (scene.pictures?.length ?? 0) - uploads.filter((u) => !u.replaces).length;
  const addFiles = async (files: File[], opts?: Parameters<AddFiles>[1]) => {
    setNotice(null);
    if (illustration) return setNotice("This block shows a full-screen illustration. Choose “Make it movable” first, or go to another block.");
    if (opts?.replaces) return void onAddFiles(files, opts);
    if (room <= 0) return setNotice(`A scene can hold ${MAX_PICTURES} objects. Delete one to add another.`);
    if (files.length > room) setNotice(`Only the first ${room} fit. A scene can hold ${MAX_PICTURES} objects.`);
    const ids = await onAddFiles(files.slice(0, room), opts);
    // Selected as soon as it is there
    if (ids.length) setSelectedKey(`picture:${ids.at(-1)}`);
  };
  const chooseFiles = async (replaces?: string) => {
    const files = await pickFiles(!replaces);
    if (files.length) await addFiles(files, replaces ? { replaces } : undefined);
  };

  const paste = useRef<(e: ClipboardEvent) => void>(() => undefined);
  const deselect = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    deselect.current = (e) => {
      if (e.defaultPrevented || busy || !selected || document.querySelector("dialog[open]")) return;
      setSelectedKey(null);
      e.preventDefault();
    };
    paste.current = (e) => {
      if (e.defaultPrevented || busy || document.querySelector("dialog[open]")) return;
      const files = filesFromTransfer(e.clipboardData);
      const typing = isEditableTarget(e.target) || isEditableTarget(document.activeElement);
      if (typing && (!files.length || hasPlainText(e.clipboardData))) return; // text for a text field
      if (files.length) {
        e.preventDefault();
        return void addFiles(files, { pasted: true });
      }
      // Anywhere but on the canvas this may have nothing to do with the scene.
      if (!roomy && !root.current?.contains(document.activeElement)) return;
      setNotice(
        hasOnlyLinkOrHtml(e.clipboardData)
          ? "That was a link or part of a web page, not the image itself. Right-click the image, choose “Copy image” and paste again, or upload it."
          : "There is no image to paste. Copy an image first, or upload it.",
      );
    };
  });
  useEffect(() => {
    const me = { visible: () => !!root.current?.getClientRects().length };
    canvases.push(me);
    const onPaste = (e: ClipboardEvent) => {
      if (canvases.findLast((c) => c.visible()) === me) paste.current(e);
    };
    // Also when the focus was on a button that is gone by now, such as the toolbar of what was just deleted
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && document.activeElement === document.body && canvases.findLast((c) => c.visible()) === me) deselect.current(e);
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("paste", onPaste);
      canvases.splice(canvases.indexOf(me), 1);
    };
  }, []);
  // A file let go next to the canvas must not replace the page.
  useEffect(() => {
    if (!roomy) return;
    const keep = (e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, [roomy]);
  const carriesImage = (e: React.DragEvent) => e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/uri-list");

  const home = selected?.kind === "picture" ? findPicture(scene, selected.id) : null;
  const characterOf = (id: string) => catalog.characters.find((c) => c.id === id);
  /** Characters, and copies of them, are replaced with another image of the same character. */
  const replaceable = (() => {
    if (!selected) return null;
    if (selected.kind === "picture") {
      const character = home?.picture.characterId ? characterOf(home.picture.characterId) : undefined;
      if (!home || !character) return null;
      return { character, value: home.picture.illustrationId, onPick: (id: string | undefined) => onEdit((s) => updatePicture(s, selected.id, { illustrationId: id ?? defaultImage(character.images)?.id ?? home.picture.illustrationId, ratio: undefined })) };
    }
    const character = characterOf(selected.id);
    if (!character) return null;
    const written = scene.blocks.find((b) => b.id === block.blockId);
    const now = characters.map((c) => ({ characterId: c.characterId, imageId: c.image?.id ?? null }));
    return {
      character,
      value: isSpeaker(selected) ? written?.imageId : now.find((c) => c.characterId === selected.id)?.imageId ?? undefined,
      onPick: (id: string | undefined) => onEdit((s) => setCharacterImage(s, block.blockId, selected.id, id, now)),
    };
  })();
  const art = home && !home.picture.characterId ? catalog.illustrations.find((i) => i.id === home.picture.illustrationId) : undefined;
  const saveToLibrary = async () => {
    if (!art) return;
    setSaving(true);
    setNotice(await onSaveToLibrary(art.id));
    setSaving(false);
  };
  const canCopy = !!previous && Object.keys(finalLayout(previous.scene)).length > 0;

  return (
    <div
      ref={root}
      className="grid min-w-0 gap-3"
      data-testid="arranger"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || !selected || (e.target as HTMLElement).closest("dialog")) return;
        setSelectedKey(null);
        e.preventDefault();
      }}
    >
      <div
        ref={canvas}
        className="relative"
        onDragOver={(e) => {
          if (!carriesImage(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
        onDrop={(e) => {
          setDropping(false);
          if (!carriesImage(e)) return;
          e.preventDefault();
          const files = filesFromTransfer(e.dataTransfer);
          if (files.length) void addFiles(files, { at: pointAt(e) });
          else setNotice("That was a link, not an image file. Save the image first, then drop the file here or upload it.");
        }}
      >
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
              layer: c.layer,
              dimmed: !!speakerId && c.characterId !== speakerId,
            };
          })}
          pictures={pictures.map((p) => {
            const box = boxOf.get(`picture:${p.id}`)!;
            return { ...p, x: box.cx, y: box.cy, height: box.h, ratio: p.ratio === null ? null : box.aspect, rotation: box.rotation };
          })}
          still={!!active}
          illustration={illustration?.src}
          kind={block.line.kind === "narration" ? "narration" : "dialogue"}
          speaker={block.line.speakerName ?? undefined}
          nameColor={block.look.nameColor}
          theme={block.look.theme}
          line={block.line.content || "…"}
          showDialogue={showBox && !empty}
          fadeDialogue={!!draft && !draft.until}
          fontScale={fontScale}
        />

        {/* Everything that can be grabbed, over the drawing and its dialogue box. */}
        {!illustration && (
          <div
            ref={stage}
            className="absolute inset-x-0 top-0 z-20 aspect-video focus:outline-none"
            tabIndex={-1}
            onPointerDown={() => {
              setSelectedKey(null);
              // So that pasting is meant for the scene from here on
              stage.current?.focus({ preventScroll: true });
            }}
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
                    aria-label={`${item.name}. Drag to move. Arrow keys move, plus and minus resize${item.kind === "picture" ? ", comma and full stop turn" : ""}.`}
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
                    style={{ left: `${item.box.cx}%`, top: `${item.box.cy}%`, width: `${widthOf(item.box)}%`, height: `${item.box.h}%`, zIndex: on ? 999 : item.layer, ...(item.box.rotation ? { rotate: `${item.box.rotation}deg` } : {}) }}
                  />
                );
              })}
              {uploads
                .filter((u) => !u.error && !u.replaces && !items.some((i) => i.id === u.id))
                .map((u) => (
                  <div
                    key={u.id}
                    className="pointer-events-none absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center"
                    style={{ left: `${u.x}%`, top: `${u.y}%`, height: `${u.height}%`, aspectRatio: u.aspect, zIndex: 998 }}
                    data-testid="scene-upload"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- the file on this computer, until it is stored */}
                    <img src={u.url} alt="" className="absolute inset-0 h-full w-full opacity-60" />
                    <span className="relative grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white">
                      <Loader2 className="h-5 w-5 animate-spin" aria-label={`Adding ${u.name}`} />
                    </span>
                  </div>
                ))}
            </div>
            {selected?.kind === "picture" && <TurnHandle box={selected.box} onPress={(e) => press(e, selected, "turn")} />}
            {selected &&
              CORNERS.map((c) => ({ ...c, at: pointOn(selected.box, c.x, c.y), cursor: cursorAt(c.angle + (selected.box.rotation ?? 0)) })).map((c) => (
                <span
                  key={c.name}
                  data-testid={`resize-${c.name}`}
                  title="Drag to resize"
                  onPointerDown={(e) => press(e, selected, c)}
                  className={cn("absolute z-10 grid h-9 w-9 touch-none place-items-center sm:h-7 sm:w-7", c.cursor)}
                  // Corners outside the scene keep their handle at its edge, so big artwork can always be made smaller.
                  style={{
                    left: `${edge(c.at.x)}%`,
                    top: `${edge(c.at.y)}%`,
                    transform: `translate(calc(-50% + ${Math.sign(c.at.x - selected.box.cx) * 3}px), calc(-50% + ${Math.sign(c.at.y - selected.box.cy) * 3}px))`,
                  }}
                >
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-accent bg-white shadow-md" />
                </span>
              ))}
          </div>
        )}
        {dropping && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-30 grid aspect-video place-items-center rounded-2xl border-2 border-dashed border-accent bg-bg/50" data-testid="drop-hint">
            <span className="rounded-full bg-surface-strong px-4 py-2 text-sm text-ink">Drop the image to add it to the scene</span>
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

      {notice && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-xs text-ink" data-testid="canvas-notice">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden />
          <span className="min-w-0 flex-1">{notice}</span>
          <Button size="sm" variant="secondary" onClick={() => void chooseFiles()}>
            Upload image
          </Button>
          <Tool label="Close this message" onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </Tool>
        </div>
      )}
      {uploads
        .filter((u) => u.error)
        .map((u) => (
          <div key={u.id} role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-ink" data-testid="upload-error">
            <span className="min-w-0 flex-1">
              {u.name} wasn&rsquo;t added. {u.error}
            </span>
            <Button size="sm" variant="secondary" onClick={() => onRetry(u)}>
              Try again
            </Button>
            <Tool label={`Dismiss ${u.name}`} onClick={() => onDismiss(u.id)}>
              <X className="h-4 w-4" />
            </Tool>
          </div>
        ))}

      {selected ? (
        <div className="grid gap-1.5 rounded-2xl border border-accent/40 bg-accent-soft/40 p-2" data-testid="arrange-toolbar" role="toolbar" aria-label={`${selected.name}`}>
          <div className="flex items-center justify-between sm:justify-start sm:gap-0.5">
            <Tool label="Replace image" text={roomy && "Replace"} disabled={selected.kind === "character" && !characterOf(selected.id)?.images.length} onClick={() => setPicking("replace")}>
              <RefreshCw className="h-4 w-4" />
            </Tool>
            <Tool label="Smaller" onClick={() => resizeBy(selected, 1 / SIZE_STEP)}>
              <Minus className="h-4 w-4" />
            </Tool>
            <span className="hidden w-10 text-center text-xs tabular-nums text-ink-muted sm:block" title="Height, compared to the scene">
              {Math.round(selected.box.h)}%
            </span>
            <Tool label="Larger" onClick={() => resizeBy(selected, SIZE_STEP)}>
              <Plus className="h-4 w-4" />
            </Tool>
            <Tool
              label="Reset position and size" text={roomy && "Reset"}
              disabled={selected.kind === "character" && !isArranged(scene, selected.id)}
              onClick={() =>
                onEdit((s) => (selected.kind === "character" ? resetCharacter(s, selected.id) : updatePicture(s, selected.id, { ...startFor(aspects[pictures.find((p) => p.id === selected.id)?.src ?? ""] ?? 1), ratio: undefined, rotation: undefined })), `${selected.name} is back at the default position and size.`)
              }
            >
              <RotateCcw className="h-4 w-4" />
            </Tool>
            <Tool label="Send backward" text={roomy && "Backward"} disabled={stack[0] === selected.id} onClick={() => layer(selected, -1)}>
              <ArrowDownToLine className="h-4 w-4" />
            </Tool>
            <Tool label="Bring forward" text={roomy && "Forward"} disabled={stack.at(-1) === selected.id} onClick={() => layer(selected, 1)}>
              <ArrowUpToLine className="h-4 w-4" />
            </Tool>
            <Tool label="Duplicate" text={roomy && "Duplicate"} disabled={!copyRoom(selected) || (selected.kind === "character" && !characters.find((c) => c.characterId === selected.id)?.image)} onClick={() => duplicate(selected)}>
              <CopyPlus className="h-4 w-4" />
            </Tool>
            <Tool label={selected.kind === "character" ? `Take off screen from block ${blockNumber} on` : "Delete"} text={roomy && "Delete"} onClick={() => remove(selected)}>
              <Trash2 className="h-4 w-4" />
            </Tool>
            <span className="hidden flex-1 sm:block" />
            <Tool label="Deselect" onClick={() => setSelectedKey(null)}>
              <X className="h-4 w-4" />
            </Tool>
          </div>
          <div className="flex items-center gap-1.5">
            <p className="min-w-0 max-w-[40%] shrink-0 truncate pl-1.5 text-sm font-medium text-ink">{selected.name}</p>
            {selected.kind === "character" ? (
              <CharacterSpan item={selected} scene={scene} blockId={block.blockId} blockNumber={blockNumber} onEdit={onEdit} />
            ) : (
              home && (
                <>
                  {empty ? (
                    <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">Shows for the whole scene</span>
                  ) : (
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
                  )}
                  <Tool label="Turn by 15 degrees" onClick={() => turnBy(selected, TURN_STEP)}>
                    <RotateCw className="h-4 w-4" />
                    {!!selected.box.rotation && <span className="pr-1 tabular-nums">{Math.round(selected.box.rotation)}°</span>}
                  </Tool>
                  <Tool
                    label={selected.stretched ? "Restore the original proportions" : "Unlock proportions (allows stretching)"}
                    onClick={() => onEdit((s) => updatePicture(s, selected.id, { ratio: selected.stretched ? undefined : pictureGeometry(selected.box, true).ratio }))}
                  >
                    {selected.stretched ? <LockOpen className="h-4 w-4 text-gold" /> : <Lock className="h-4 w-4" />}
                  </Tool>
                  {art && (
                    <Tool
                      label={art.inLibrary === false ? "Save to library, to use it in other scenes and stories" : "In your library"}
                      text={art.inLibrary === false ? "Save to library" : "In library"}
                      disabled={saving || art.inLibrary !== false}
                      onClick={() => void saveToLibrary()}
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : art.inLibrary === false ? <BookmarkPlus className="h-4 w-4" /> : <BookmarkCheck className="h-4 w-4 text-success" />}
                    </Tool>
                  )}
                </>
              )
            )}
          </div>
        </div>
      ) : (
        !illustration && (
          <p className="flex items-start gap-1.5 text-xs text-ink-muted">
            <Move className="mt-px h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
            <span>
              {items.length ? "Click a character or object to select it. Drag it to move it, pull a corner to resize it." : empty ? "Characters show up here once they speak." : "Characters show up here once they speak, ready to be moved."}{" "}
              <span className="[@media(hover:none)]:hidden">Paste an image with Ctrl + V (⌘ + V), or drop one on the scene.</span>
            </span>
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
        {block.away.map((c) => (
          <button
            key={c.characterId}
            type="button"
            onClick={() => onEdit((s) => bringBack(s, c.characterId))}
            title={`${c.name} was taken off the screen`}
            className="inline-flex max-w-[12rem] items-center gap-1 rounded-full border border-dashed border-line-strong px-3 py-1 text-xs text-ink-muted transition hover:border-accent hover:text-ink"
          >
            <Plus className="h-3 w-3 shrink-0" aria-hidden />
            <span className="truncate">Bring back {c.name}</span>
          </button>
        ))}
        <div className="ml-auto flex items-center">
          {previous && canCopy && (
            <Tool label={`Use the places from ${previous.name}`} onClick={() => onEdit((s) => copyArrangement(s, previous.scene), `Characters stand where ${previous.name} ends.`)}>
              <ClipboardPaste className="h-4 w-4" />
            </Tool>
          )}
          {!empty && <Tool label="Who is on screen" text={roomy && "Characters"} onClick={() => setPicking("who")}>
            <Users className="h-4 w-4" />
          </Tool>}
          <Tool label={room > 0 ? "Add from your library" : `A scene can hold ${MAX_PICTURES} objects`} text={roomy && "Library"} disabled={room <= 0 || !!illustration} onClick={() => setPicking("add")}>
            <Images className="h-4 w-4" />
          </Tool>
          <button
            type="button"
            disabled={room <= 0 || !!illustration}
            onClick={() => void chooseFiles()}
            className="mx-1 inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-2.5 text-xs text-ink transition hover:border-accent hover:bg-accent-soft disabled:opacity-30 sm:h-8"
          >
            <Upload className="h-3.5 w-3.5 text-accent" aria-hidden /> Upload image
          </button>
          <Tool label={showBox ? "Hide the dialogue box while arranging" : "Show the dialogue box"} onClick={() => setShowBox((v) => !v)}>
            {showBox ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 text-gold" />}
          </Tool>
        </div>
      </div>

      {onEnlarge && (
        <Button size="sm" variant="secondary" icon={<Maximize2 className="h-3.5 w-3.5" />} onClick={onEnlarge}>
          Open the full-size scene editor
        </Button>
      )}

      <IllustrationPicker open={picking === "add" || (picking === "replace" && !replaceable)} onClose={() => setPicking(null)} catalog={catalog} onPlace={place} onUpload={() => void chooseFiles(picking === "replace" && selected?.kind === "picture" ? selected.id : undefined)} title={picking === "replace" ? "Replace image" : "Add to the scene"} />
      <Modal open={picking === "replace" && !!replaceable} onClose={() => setPicking(null)} title="Replace image" className="!w-[min(94vw,560px)]">
        {replaceable && (
          <div className="p-5">
            <ImageStrip
              character={replaceable.character}
              value={replaceable.value}
              onChange={(imageId) => {
                replaceable.onPick(imageId);
                setPicking(null);
              }}
            />
          </div>
        )}
      </Modal>
      <OnScreenPicker
        open={picking === "who"}
        onClose={() => setPicking(null)}
        characters={catalog.characters}
        current={block}
        value={scene.blocks.find((b) => b.id === block.blockId)?.onScreen}
        onPick={(onScreen) => onEdit((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === block.blockId ? withOnScreen(b, onScreen) : b)) }))}
      />
    </div>
  );
}

/** The knob above an object that turns it. */
function TurnHandle({ box, onPress }: { box: Box; onPress: (e: React.PointerEvent) => void }) {
  // Below the object when there is no scene left above it
  const top = pointOn(box, 0, -1);
  const side = top.y < 6 || top.x < 0 || top.x > 100 ? 1 : -1;
  const at = side === -1 ? top : pointOn(box, 0, 1);
  const angle = ((box.rotation ?? 0) * Math.PI) / 180;
  const [ox, oy] = [-Math.sin(angle) * side * 26, Math.cos(angle) * side * 26];
  return (
    <span
      data-testid="rotate-handle"
      title="Drag to turn. Hold Shift for steps of 15°."
      onPointerDown={onPress}
      className="absolute z-10 grid h-9 w-9 cursor-grab touch-none place-items-center active:cursor-grabbing sm:h-7 sm:w-7"
      style={{ left: `${edge(at.x)}%`, top: `${edge(at.y)}%`, transform: `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))` }}
    >
      <span className="grid h-5 w-5 place-items-center rounded-full border-2 border-accent bg-white text-black shadow-md">
        <RotateCw className="h-2.5 w-2.5" strokeWidth={3} aria-hidden />
      </span>
    </span>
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
      className="min-w-0 flex-1 cursor-pointer rounded-lg border border-line bg-bg-elevated/70 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
    >
      {options.map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </select>
  );
}

function Tool({ label, text, onClick, disabled, children }: { label: string; /** Shown next to the icon where there is room. */ text?: string | false; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn("inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg text-xs text-ink-muted transition hover:bg-line hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent sm:h-8 sm:min-w-8", text && "lg:px-2")}
    >
      {children}
      {text && <span className="hidden lg:inline">{text}</span>}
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
