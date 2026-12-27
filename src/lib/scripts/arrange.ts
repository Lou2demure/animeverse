import { SPRITE_BASE_HEIGHT } from "@/lib/visuals/display";
import { MAX_PICTURES, PICTURE_LIMITS, PLACEMENT_LIMITS, type Picture, type Placement, type ScriptBlock, type ScriptScene } from "./format";

/**
 * Arranging a scene: the arithmetic of dragging and resizing on the preview,
 * and the changes that writes into the script. Pure module.
 *
 * On the preview everything is a box. `cx`, `cy` (its centre) and `h` are in %
 * of the stage's width, height and height; `aspect` is width ÷ height of the
 * artwork, so a box always has the artwork's own shape.
 */
export type Box = { cx: number; cy: number; h: number; aspect: number };
export type Corner = { x: -1 | 1; y: -1 | 1 };
type HeightLimits = { min: number; max: number };

/** Stage height ÷ stage width. */
const STAGE = 9 / 16;
/** How much of a box always stays on the stage, so nothing can be dragged out of reach. */
const VISIBLE = 5;

export const SPRITE_HEIGHT: HeightLimits = { min: (SPRITE_BASE_HEIGHT * PLACEMENT_LIMITS.scale.min) / 100, max: (SPRITE_BASE_HEIGHT * PLACEMENT_LIMITS.scale.max) / 100 };
export const PICTURE_HEIGHT: HeightLimits = PICTURE_LIMITS.height;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number, step = 100) => Math.round(n * step) / step;
/** A box's width in % of the stage's width. */
export const widthOf = (b: Box) => b.h * b.aspect * STAGE;

export function boxOfPlacement(p: Placement, aspect: number): Box {
  const h = (SPRITE_BASE_HEIGHT * p.scale) / 100;
  return { cx: p.x, cy: 100 + p.y - h / 2, h, aspect };
}

export function placementOfBox(b: Box): Placement {
  const { x, y, scale } = PLACEMENT_LIMITS;
  return {
    x: round(clamp(b.cx, x.min, x.max)),
    y: round(clamp(b.cy + b.h / 2 - 100, y.min, y.max)),
    scale: round(clamp((b.h / SPRITE_BASE_HEIGHT) * 100, scale.min, scale.max)),
  };
}

export function pictureGeometry(b: Box, stretched: boolean): Pick<Picture, "x" | "y" | "height" | "ratio"> {
  const { x, y, height, ratio } = PICTURE_LIMITS;
  return {
    x: round(clamp(b.cx, x.min, x.max)),
    y: round(clamp(b.cy, y.min, y.max)),
    height: round(clamp(b.h, height.min, height.max)),
    ratio: stretched ? round(clamp(b.aspect, ratio.min, ratio.max), 10_000) : undefined,
  };
}

/** Keeps part of a box on the stage. */
export function keepInReach(b: Box): Box {
  const w = widthOf(b);
  return {
    ...b,
    cx: clamp(clamp(b.cx, VISIBLE - w / 2, 100 - VISIBLE + w / 2), PLACEMENT_LIMITS.x.min, PLACEMENT_LIMITS.x.max),
    cy: clamp(b.cy, VISIBLE - b.h / 2, 100 - VISIBLE + b.h / 2),
  };
}

export function moveBox(b: Box, dx: number, dy: number): Box {
  return keepInReach({ ...b, cx: b.cx + dx, cy: b.cy + dy });
}

/**
 * Drags one corner by dx, dy (% of the stage); the opposite corner stays where
 * it is. The shape is kept unless `stretch` is set.
 */
export function resizeBox(b: Box, corner: Corner, dx: number, dy: number, limits: HeightLimits, stretch = false): Box {
  // In units of the stage's height, so both directions are comparable.
  const w = b.h * b.aspect;
  const right = (corner.x * dx) / STAGE;
  const down = corner.y * dy;
  let h: number;
  let aspect = b.aspect;
  if (stretch) {
    h = clamp(b.h + down, limits.min, limits.max);
    aspect = clamp(Math.max(limits.min, w + right) / h, PICTURE_LIMITS.ratio.min, PICTURE_LIMITS.ratio.max);
  } else {
    h = clamp(b.h * (1 + (right * w + down * b.h) / (w * w + b.h * b.h)), limits.min, limits.max);
  }
  return keepInReach({ cx: b.cx + (corner.x * (h * aspect - w) * STAGE) / 2, cy: b.cy + (corner.y * (h - b.h)) / 2, h, aspect });
}

/** Bigger or smaller by a factor. Characters keep their feet where they are, illustrations their centre. */
export function scaleBox(b: Box, factor: number, limits: HeightLimits, from: "feet" | "centre"): Box {
  const h = clamp(b.h * factor, limits.min, limits.max);
  return keepInReach({ ...b, h, cy: from === "feet" ? b.cy + (b.h - h) / 2 : b.cy });
}

// ---------------------------------------------------------------------------
// Characters: one place per scene, plus moves from a block on
// ---------------------------------------------------------------------------
/** What decides where a character stands at a block: that scene's arrangement, or the last block that moved them. */
export type PlacementSource = { kind: "scene" } | { kind: "block"; blockId: string };

export function placementSource(scene: ScriptScene, blockId: string, characterId: string): PlacementSource {
  const at = scene.blocks.findIndex((b) => b.id === blockId);
  const by = scene.blocks.slice(0, at + 1).findLast((b) => b.layout?.[characterId]);
  return by ? { kind: "block", blockId: by.id } : { kind: "scene" };
}

type HasLayout = { layout?: Record<string, Placement> };

function withPlacement<T extends HasLayout>(x: T, characterId: string, p: Placement | null): T {
  if (!p && !x.layout?.[characterId]) return x;
  const { layout, ...rest } = x;
  const next = { ...layout };
  if (p) next[characterId] = p;
  else delete next[characterId];
  return { ...(rest as T), ...(Object.keys(next).length ? { layout: next } : {}) };
}

const editBlock = (scene: ScriptScene, blockId: string, change: (b: ScriptBlock) => ScriptBlock): ScriptScene => ({
  ...scene,
  blocks: scene.blocks.map((b) => (b.id === blockId ? change(b) : b)),
});

export function placeCharacter(scene: ScriptScene, characterId: string, p: Placement, where: PlacementSource): ScriptScene {
  return where.kind === "scene" ? withPlacement(scene, characterId, p) : editBlock(scene, where.blockId, (b) => withPlacement(b, characterId, p));
}

/** One place for the whole scene: every later move of this character is dropped. */
export function placeForWholeScene(scene: ScriptScene, characterId: string, p: Placement): ScriptScene {
  return { ...withPlacement(scene, characterId, p), blocks: scene.blocks.map((b) => withPlacement(b, characterId, null)) };
}

/** Back to the default place and size in this scene (also clears a fixed slot chosen before dragging existed). */
export function resetCharacter(scene: ScriptScene, characterId: string): ScriptScene {
  return {
    ...withPlacement(scene, characterId, null),
    blocks: scene.blocks.map((b) => {
      const next = withPlacement(b, characterId, null);
      if (!next.onScreen?.some((c) => c.characterId === characterId && c.position)) return next;
      return {
        ...next,
        onScreen: next.onScreen.map((c) => {
          if (c.characterId !== characterId) return c;
          const { position: _p, ...rest } = c;
          void _p;
          return rest;
        }),
      };
    }),
  };
}

export function isArranged(scene: ScriptScene, characterId: string): boolean {
  return !!scene.layout?.[characterId] || scene.blocks.some((b) => b.layout?.[characterId] || b.onScreen?.some((c) => c.characterId === characterId && c.position));
}

/** Where everyone who was moved stands when a scene ends. */
export function finalLayout(scene: ScriptScene): Record<string, Placement> {
  return Object.assign({}, scene.layout, ...scene.blocks.map((b) => b.layout));
}

/** Starts a scene the way the scene before it ended. Characters who weren't moved there stay as they are. */
export function copyArrangement(scene: ScriptScene, from: ScriptScene): ScriptScene {
  return { ...scene, layout: { ...scene.layout, ...finalLayout(from) } };
}

// ---------------------------------------------------------------------------
// Illustrations placed on the scene
// ---------------------------------------------------------------------------
export type PictureSpan = "scene" | "onward" | "block";
/** Where an illustration is kept: `blockId` is null for the whole scene. */
export type PictureHome = { blockId: string | null; span: PictureSpan; picture: Picture };

export function findPicture(scene: ScriptScene, id: string): PictureHome | null {
  const whole = scene.pictures?.find((p) => p.id === id);
  if (whole) return { blockId: null, span: "scene", picture: whole };
  for (const b of scene.blocks) {
    const picture = b.pictures?.find((p) => p.id === id);
    if (picture) return { blockId: b.id, span: picture.stays ? "onward" : "block", picture };
  }
  return null;
}

type HasPictures = { pictures?: Picture[] };

function withPictures<T extends HasPictures>(x: T, change: (list: Picture[]) => Picture[]): T {
  const { pictures, ...rest } = x;
  const next = change(pictures ?? []);
  return { ...(rest as T), ...(next.length ? { pictures: next } : {}) };
}

/** Drops keys that were cleared, so what is saved compares equal to what is read back. */
const tidy = <T extends object>(x: T): T => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== false)) as T;

export function updatePicture(scene: ScriptScene, id: string, patch: Partial<Picture>): ScriptScene {
  const home = findPicture(scene, id);
  if (!home) return scene;
  const change = (list: Picture[]) => list.map((p) => (p.id === id ? tidy({ ...p, ...patch }) : p));
  return home.blockId ? editBlock(scene, home.blockId, (b) => withPictures(b, change)) : withPictures(scene, change);
}

export function removePicture(scene: ScriptScene, id: string): ScriptScene {
  const home = findPicture(scene, id);
  if (!home) return scene;
  const change = (list: Picture[]) => list.filter((p) => p.id !== id);
  return home.blockId ? editBlock(scene, home.blockId, (b) => withPictures(b, change)) : withPictures(scene, change);
}

/** Whether one more illustration fits where it would be kept. */
export function roomForPicture(scene: ScriptScene, span: PictureSpan, blockId: string): boolean {
  const list = span === "scene" ? scene.pictures : scene.blocks.find((b) => b.id === blockId)?.pictures;
  return (list?.length ?? 0) < MAX_PICTURES;
}

/** Adds an illustration. Does nothing when there is no room for more. */
export function addPicture(scene: ScriptScene, picture: Picture, span: PictureSpan, blockId: string): ScriptScene {
  if (!roomForPicture(scene, span, blockId)) return scene;
  const p = tidy({ ...picture, stays: span === "onward" });
  const add = (list: Picture[]) => [...list, p];
  return span === "scene" ? withPictures(scene, add) : editBlock(scene, blockId, (b) => withPictures(b, add));
}

/** Changes how long an illustration shows. `blockId` is where it starts, if it doesn't show for the whole scene. */
export function setPictureSpan(scene: ScriptScene, id: string, span: PictureSpan, blockId: string): ScriptScene {
  const home = findPicture(scene, id);
  if (!home) return scene;
  const without = removePicture(scene, id);
  return roomForPicture(without, span, blockId) ? addPicture(without, home.picture, span, blockId) : scene;
}
