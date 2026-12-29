import { SPRITE_BASE_HEIGHT } from "@/lib/visuals/display";
import { MAX_LAYERS, MAX_PICTURES, newPicture, PICTURE_LIMITS, PICTURE_START, PLACEMENT_LIMITS, type Picture, type Placement, type ScriptBlock, type ScriptScene } from "./format";

/**
 * Arranging a scene: the arithmetic of dragging and resizing on the preview,
 * and the changes that writes into the script. Pure module.
 *
 * On the preview everything is a box. `cx`, `cy` (its centre) and `h` are in %
 * of the stage's width, height and height; `aspect` is width ÷ height of the
 * artwork, so a box always has the artwork's own shape.
 * `rotation` turns it clockwise around its centre, in degrees.
 */
export type Box = { cx: number; cy: number; h: number; aspect: number; rotation?: number };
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

export function pictureGeometry(b: Box, stretched: boolean): Pick<Picture, "x" | "y" | "height" | "ratio" | "rotation"> {
  const { x, y, height, ratio } = PICTURE_LIMITS;
  return {
    x: round(clamp(b.cx, x.min, x.max)),
    y: round(clamp(b.cy, y.min, y.max)),
    height: round(clamp(b.h, height.min, height.max)),
    rotation: b.rotation ? round(b.rotation, 10) : undefined,
    ratio: stretched ? round(clamp(b.aspect, ratio.min, ratio.max), 10_000) : undefined,
  };
}

const turnOf = (b: Box) => {
  const a = ((b.rotation ?? 0) * Math.PI) / 180;
  return { sin: Math.sin(a), cos: Math.cos(a) };
};

/** A point of a box on the stage: (-1, -1) is its top left corner, (1, 1) its bottom right one, wherever turning took them. */
export function pointOn(b: Box, x: number, y: number): { x: number; y: number } {
  const { sin, cos } = turnOf(b);
  // In units of the stage's height, so that turning doesn't distort.
  const [px, py] = [(x * b.h * b.aspect) / 2, (y * b.h) / 2];
  return { x: b.cx + (px * cos - py * sin) * STAGE, y: b.cy + px * sin + py * cos };
}

/** Whether a point of the stage lies on a box. */
export function covers(b: Box, x: number, y: number): boolean {
  const { sin, cos } = turnOf(b);
  const [px, py] = [(x - b.cx) / STAGE, y - b.cy];
  return Math.abs(px * cos + py * sin) <= (b.h * b.aspect) / 2 && Math.abs(py * cos - px * sin) <= b.h / 2;
}

/** Keeps part of a box on the stage. */
export function keepInReach(b: Box): Box {
  const { sin, cos } = turnOf(b);
  // The upright rectangle around it
  const w = (b.h * b.aspect * Math.abs(cos) + b.h * Math.abs(sin)) * STAGE;
  const h = b.h * b.aspect * Math.abs(sin) + b.h * Math.abs(cos);
  return {
    ...b,
    cx: clamp(clamp(b.cx, VISIBLE - w / 2, 100 - VISIBLE + w / 2), PLACEMENT_LIMITS.x.min, PLACEMENT_LIMITS.x.max),
    cy: clamp(b.cy, VISIBLE - h / 2, 100 - VISIBLE + h / 2),
  };
}

/** Turns a box to an angle, kept between -180 and 180. Close to upright, level or upside down it snaps, so straight is easy to hit. */
export function turnBox(b: Box, degrees: number, snap = 3): Box {
  let r = ((((degrees + 180) % 360) + 360) % 360) - 180;
  const straight = Math.round(r / 90) * 90;
  if (Math.abs(r - straight) <= snap) r = straight === -180 ? 180 : straight;
  return keepInReach({ ...b, rotation: r });
}

/** The angle of the pointer seen from the centre of a box, clockwise from straight up. `x` and `y` in % of the stage. */
export function angleTo(b: Box, x: number, y: number): number {
  return (Math.atan2((x - b.cx) / STAGE, b.cy - y) * 180) / Math.PI;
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
  const { sin, cos } = turnOf(b);
  // The movement as the box sees it, along its own sides
  const right = corner.x * ((dx / STAGE) * cos + dy * sin);
  const down = corner.y * (dy * cos - (dx / STAGE) * sin);
  let h: number;
  let aspect = b.aspect;
  if (stretch) {
    h = clamp(b.h + down, limits.min, limits.max);
    aspect = clamp(Math.max(limits.min, w + right) / h, PICTURE_LIMITS.ratio.min, PICTURE_LIMITS.ratio.max);
  } else {
    h = clamp(b.h * (1 + (right * w + down * b.h) / (w * w + b.h * b.h)), limits.min, limits.max);
  }
  const [px, py] = [(corner.x * (h * aspect - w)) / 2, (corner.y * (h - b.h)) / 2];
  return keepInReach({ ...b, cx: b.cx + (px * cos - py * sin) * STAGE, cy: b.cy + px * sin + py * cos, h, aspect });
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
  const layers = scene.layers ?? from.layers;
  return { ...scene, layout: { ...scene.layout, ...finalLayout(from) }, ...(layers ? { layers } : {}) };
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

/** Where new art goes: the middle of the scene, as big as it can be without filling it. */
export function startFor(aspect: number): Pick<Picture, "x" | "y" | "height"> {
  const { height } = PICTURE_LIMITS;
  return { ...PICTURE_START, height: round(clamp(Math.min(PICTURE_START.height, 60 / (aspect * STAGE)), height.min, height.max)) };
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
  // Its place in `layers` is kept: moving it to another block, or undoing, finds it again.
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

/** A second one, slightly to the side, that shows as long as the first. */
export function duplicatePicture(scene: ScriptScene, id: string, copyId: string): ScriptScene {
  const home = findPicture(scene, id);
  if (!home) return scene;
  const { x, y } = PICTURE_LIMITS;
  const copy = { ...home.picture, id: copyId, x: clamp(home.picture.x + 5, x.min, x.max), y: clamp(home.picture.y + 5, y.min, y.max) };
  const next = addPicture(scene, copy, home.span, home.blockId ?? "");
  // Right in front of the one it was copied from.
  return next === scene || !scene.layers?.includes(id) ? next : { ...next, layers: scene.layers.flatMap((l) => (l === id ? [l, copyId] : [l])).slice(-MAX_LAYERS) };
}

/** A still copy of a character, next to them. The character can only be on screen once, so the copy is an illustration. */
export function pictureOfCharacter(characterId: string, imageId: string, box: Box): Picture {
  return { ...newPicture(imageId), characterId, ...tidy(pictureGeometry(keepInReach({ ...box, cx: box.cx + 8 }), false)) };
}

// ---------------------------------------------------------------------------
// Layers: what is in front of what
// ---------------------------------------------------------------------------
/**
 * Everything on the stage, back to front. Without layers of its own a scene
 * shows whoever speaks in front of the other characters; once the creator has
 * chosen an order it stays that way, whoever speaks. Newcomers keep the place
 * they would have had anyway.
 */
export function stackOf(layers: string[] | undefined, behind: string[], characters: string[], speakerId: string | null, front: string[]): string[] {
  if (!layers) return [...behind, ...characters.filter((id) => id !== speakerId), ...characters.filter((id) => id === speakerId), ...front];
  const rank = new Map(layers.map((id, i) => [id, i]));
  const base = [...behind, ...characters, ...front];
  const ordered = base.filter((id) => rank.has(id)).sort((a, b) => rank.get(a)! - rank.get(b)!);
  return base.map((id) => (rank.has(id) ? ordered.shift()! : id));
}

/** Moves one thing a step towards the front or the back. `stack` is what is on stage now, back to front. */
export function moveLayer(scene: ScriptScene, stack: string[], id: string, by: 1 | -1): ScriptScene {
  const from = stack.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= stack.length) return scene;
  const next = [...stack];
  [next[from], next[to]] = [next[to], next[from]];
  // Things that aren't on stage at this block keep their place in the list.
  const here = new Set(stack);
  const layers = (scene.layers ?? []).map((l) => (here.has(l) ? next.shift()! : l));
  return { ...scene, layers: [...layers, ...next].slice(-MAX_LAYERS) };
}

// ---------------------------------------------------------------------------
// Who is on screen, and with which image
// ---------------------------------------------------------------------------
export type OnStageNow = { characterId: string; imageId: string | null }[];

/**
 * Shows another image of a character from this block on (`undefined`: their
 * default one). For the speaker that is the line's own image; for anyone else
 * the block states who is on screen, exactly as they are now.
 */
export function setCharacterImage(scene: ScriptScene, blockId: string, characterId: string, imageId: string | undefined, now: OnStageNow): ScriptScene {
  const at = scene.blocks.findIndex((b) => b.id === blockId);
  if (at < 0) return scene;
  // Fixed slots from before characters could be dragged still count, so nobody jumps.
  const slots = new Map(scene.blocks.slice(0, at + 1).findLast((b) => b.onScreen)?.onScreen?.map((c) => [c.characterId, c.position]));
  return editBlock(scene, blockId, (b) => {
    const speaks = (id: string) => b.type === "dialogue" && b.characterId === id;
    if (speaks(characterId)) {
      const { imageId: _i, ...rest } = b;
      void _i;
      return {
        ...rest,
        ...(imageId ? { imageId } : {}),
        ...(b.onScreen ? { onScreen: b.onScreen.map((c) => (c.characterId === characterId ? tidy({ ...c, imageId: undefined }) : c)) } : {}),
      };
    }
    const list = b.onScreen ?? now.map((c) => tidy({ characterId: c.characterId, imageId: speaks(c.characterId) ? undefined : (c.imageId ?? undefined), position: slots.get(c.characterId) }));
    return { ...b, onScreen: list.map((c) => (c.characterId === characterId ? tidy({ ...c, imageId }) : c)) };
  });
}

type HasLeaves = Pick<ScriptBlock, "leaves">;
function withLeaves<T extends HasLeaves>(b: T, change: (ids: string[]) => string[]): T {
  const { leaves, ...rest } = b;
  const next = change(leaves ?? []);
  return { ...(rest as T), ...(next.length ? { leaves: next } : {}) };
}

/** Takes a character off the screen from a block on. Their lines stay. */
export function takeOffScreen(scene: ScriptScene, blockId: string, characterId: string): ScriptScene {
  return editBlock(scene, blockId, (b) => withLeaves(b, (ids) => [...ids.filter((id) => id !== characterId), characterId]));
}

/** Undoes that: they are on screen again wherever they would be. */
export function bringBack(scene: ScriptScene, characterId: string): ScriptScene {
  return { ...scene, blocks: scene.blocks.map((b) => (b.leaves?.includes(characterId) ? withLeaves(b, (ids) => ids.filter((id) => id !== characterId)) : b)) };
}

/** Sets who is on screen from a block on; anyone listed is no longer away. */
export function withOnScreen(b: ScriptBlock, onScreen: ScriptBlock["onScreen"]): ScriptBlock {
  const listed = new Set(onScreen?.map((c) => c.characterId));
  const { onScreen: _o, ...rest } = withLeaves(b, (ids) => ids.filter((id) => !listed.has(id)));
  void _o;
  return { ...rest, ...(onScreen ? { onScreen } : {}) };
}
