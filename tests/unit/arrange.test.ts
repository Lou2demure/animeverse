import { describe, expect, it } from "vitest";
import { imageMetaSchema, scenarioInputSchema, type CharacterImage, type Illustration } from "@/lib/data/schemas";
import {
  addPicture,
  boxOfPlacement,
  copyArrangement,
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
  scaleBox,
  setPictureSpan,
  SPRITE_HEIGHT,
  updatePicture,
  widthOf,
} from "@/lib/scripts/arrange";
import { compileScript } from "@/lib/scripts/compile";
import { copyBlock, copyScene, MAX_PICTURES, newPicture, scriptContentSchema, type ScriptBlock, type ScriptContent, type ScriptScene } from "@/lib/scripts/format";
import { buildVisualCatalog } from "@/lib/visuals/catalog";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const file = (p: string) => ({ storagePath: p, thumbnailPath: `${p}.thumb.webp`, width: 10, height: 10, contentType: "image/png", byteSize: 1, hasAlpha: true });
const img = (id: number, meta: Partial<CharacterImage>) =>
  ({ ...imageMetaSchema.parse({ category: "expression", ...meta }), ...file(`u/c/${id}.png`), id: uuid(id), isPrimary: false, sortOrder: id, createdAt: "", ...meta }) as CharacterImage;
const [A, B, LETTER, ROOF, HAPPY] = [1, 2, 30, 10, 101].map(uuid);

const catalog = buildVisualCatalog({
  scenario: scenarioInputSchema.parse({
    title: "Academy",
    cast: [A, B].map((characterId) => ({ characterId })),
    // A place with its own setting for A: what the creator dragged wins over it.
    locations: [{ id: ROOF, name: "Rooftop", isDefault: true, characterDisplay: { [A]: { x: 20, scale: 90 } } }],
    illustrationLinks: [{ illustrationId: LETTER, trigger: "custom", condition: "x" }],
  }),
  characters: [
    { id: A, name: "Aoi", images: [img(100, { category: "main", isPrimary: true }), img(101, { expression: "happy" })] },
    { id: B, name: "Ben", images: [img(110, { category: "main", isPrimary: true })] },
  ],
  backgrounds: [],
  illustrations: [{ id: LETTER, name: "Letter", description: "", tags: [], characterIds: [], createdAt: "", updatedAt: "", ...file("u/i.png") } as Illustration],
});

let n = 5000;
const say = (characterId: string, more: Partial<ScriptBlock> = {}): ScriptBlock => ({ id: uuid(n++), type: "dialogue", characterId, text: "…", ...more });
const scene = (...blocks: ScriptBlock[]): ScriptScene => ({ id: uuid(n++), name: "S", blocks });
const story = (...scenes: ScriptScene[]): ScriptContent => ({ scenes, names: {} });
const play = (...scenes: ScriptScene[]) => {
  const content = story(...scenes);
  expect(scriptContentSchema.parse(JSON.parse(JSON.stringify(content)))).toEqual(content); // saves and reads back unchanged
  return compileScript(content, catalog, "You");
};
const at = (c: ReturnType<typeof play>, line: number, id: string) => {
  const { x, y, scale } = c.lines[line].stage.characters.find((k) => k.characterId === id)!.placement;
  return { x, y, scale };
};
const LEFT = { x: 12.5, y: -20, scale: 60 };
const RIGHT = { x: 91, y: 30, scale: 250 };

describe("where characters stand", () => {
  it("uses the saved place exactly, for that character and that scene only", () => {
    const plain = play(scene(say(A), say(B)), scene(say(A), say(B)));
    const first = scene(say(A), say(B));
    const c = play(placeCharacter(first, A, LEFT, { kind: "scene" }), scene(say(A), say(B)));
    expect(at(c, 1, A)).toEqual(LEFT);
    expect(at(c, 1, B)).toEqual(at(plain, 1, B));
    expect(at(c, 3, A)).toEqual(at(plain, 3, A));
  });

  it("keeps place and size when the expression changes", () => {
    const c = play(placeCharacter(scene(say(A), say(A, { imageId: HAPPY }), say(B)), A, RIGHT, { kind: "scene" }));
    expect(c.lines[1].stage.characters[0].image?.id).toBe(HAPPY);
    expect([0, 1, 2].map((i) => at(c, i, A))).toEqual([RIGHT, RIGHT, RIGHT]);
  });

  it("can move someone from a block on, until the scene ends", () => {
    let s = placeCharacter(scene(say(A), say(B), say(A)), A, LEFT, { kind: "scene" });
    const [first, second, third] = s.blocks.map((b) => b.id);
    s = placeCharacter(s, A, RIGHT, { kind: "block", blockId: second });
    const c = play(s, scene(say(A)));
    expect([0, 1, 2].map((i) => at(c, i, A))).toEqual([LEFT, RIGHT, RIGHT]);
    expect(at(c, 3, A)).not.toEqual(RIGHT);
    expect(placementSource(s, first, A)).toEqual({ kind: "scene" });
    expect(placementSource(s, third, A)).toEqual({ kind: "block", blockId: second });
    // One place for the whole scene drops the move
    expect([0, 1, 2].map((i) => at(play(placeForWholeScene(s, A, RIGHT)), i, A))).toEqual([RIGHT, RIGHT, RIGHT]);
  });

  it("resets one character to the default, including a fixed slot from older stories", () => {
    const original = scene(say(A, { onScreen: [{ characterId: A }, { characterId: B }] }));
    let s = structuredClone(original);
    s.blocks[0].onScreen![0].position = "far_right";
    expect(isArranged(s, A)).toBe(true);
    s = placeCharacter(placeCharacter(s, A, LEFT, { kind: "scene" }), B, RIGHT, { kind: "scene" });
    const back = resetCharacter(s, A);
    expect(isArranged(back, A)).toBe(false);
    expect(at(play(back), 0, A)).toEqual(at(play(original), 0, A));
    expect(at(play(back), 0, B)).toEqual(RIGHT);
    expect(resetCharacter(back, B)).toEqual(original);
  });

  it("carries an arrangement to the next scene only when asked, and with a copied scene", () => {
    const one = placeCharacter(scene(say(A), say(B)), A, LEFT, { kind: "scene" });
    const two = copyArrangement(scene(say(A)), one);
    expect(at(play(one, two), 2, A)).toEqual(LEFT);
    expect(at(play(one, copyScene(one)), 2, A)).toEqual(LEFT);
  });
});

describe("illustrations on the scene", () => {
  const names = (c: ReturnType<typeof play>) => c.lines.map((l) => (l.stage.pictures ?? []).length);

  it("shows for the whole scene, from a block on, or with one block", () => {
    const base = scene(say(A), say(B), say(A));
    const p = newPicture(LETTER);
    const second = base.blocks[1].id;
    const whole = addPicture(base, p, "scene", second);
    expect(names(play(whole, scene(say(A))))).toEqual([3, 3, 3, 0].map((x) => (x ? 1 : 0)));
    const onward = setPictureSpan(whole, p.id, "onward", second);
    expect(names(play(onward))).toEqual([0, 1, 1]);
    expect(findPicture(onward, p.id)).toMatchObject({ blockId: second, span: "onward" });
    const once = setPictureSpan(onward, p.id, "block", second);
    expect(names(play(once))).toEqual([0, 1, 0]);
    expect(setPictureSpan(once, p.id, "scene", second)).toEqual(whole);
    expect(removePicture(once, p.id)).toEqual(base);
  });

  it("moves on its own, and keeps the artwork's shape unless stretched", () => {
    const [p, q] = [newPicture(LETTER), newPicture(LETTER)];
    let s = addPicture(addPicture(placeCharacter(scene(say(A)), A, LEFT, { kind: "scene" }), p, "scene", ""), q, "scene", "");
    s = updatePicture(s, p.id, { x: 5, y: 95, height: 20, behind: true });
    const { stage } = play(s).lines[0];
    expect(stage.pictures).toEqual([
      expect.objectContaining({ id: p.id, name: "Letter", x: 5, y: 95, height: 20, ratio: null, behind: true }),
      expect.objectContaining({ id: q.id, x: q.x, y: q.y, height: q.height, ratio: null, behind: false }),
    ]);
    expect(at(play(s), 0, A)).toEqual(LEFT);
    expect(updatePicture(updatePicture(s, p.id, { ratio: 2 }), p.id, { ratio: undefined })).toEqual(s);
  });

  it("never goes over the limit a story can be saved with", () => {
    let s = scene(say(A));
    for (let i = 0; i < MAX_PICTURES + 2; i++) s = addPicture(s, newPicture(LETTER), "scene", "");
    expect(s.pictures).toHaveLength(MAX_PICTURES);
    const own = newPicture(LETTER);
    s = addPicture(s, own, "block", s.blocks[0].id);
    expect(setPictureSpan(s, own.id, "scene", s.blocks[0].id)).toEqual(s);
    play(s);
  });

  it("copies with new ids, and a copied block doesn't double what stays on the scene", () => {
    const s = scene(say(A));
    const [once, stays] = [newPicture(LETTER), newPicture(LETTER)];
    const full = addPicture(addPicture(s, once, "block", s.blocks[0].id), stays, "onward", s.blocks[0].id);
    const copy = copyBlock(full.blocks[0]);
    expect(copy.pictures).toHaveLength(1);
    expect(copy.pictures![0].id).not.toBe(once.id);
    expect(copyScene(full).blocks[0].pictures!.map((p) => p.id)).not.toContain(stays.id);
  });

  it("leaves out a deleted illustration and says so", () => {
    const c = play(addPicture(scene(say(A)), newPicture(uuid(999)), "scene", ""));
    expect(c.lines[0].stage.pictures).toBeUndefined();
    expect(c.problems[0].message).toMatch(/illustration placed on the scene was deleted/);
  });
});

describe("dragging and resizing", () => {
  const box = boxOfPlacement({ x: 40, y: 0, scale: 100 }, 0.5);

  it("turns a box back into the same place", () => {
    expect(placementOfBox(box)).toEqual({ x: 40, y: 0, scale: 100 });
    expect(placementOfBox(moveBox(box, 10.25, -30))).toEqual({ x: 50.25, y: -30, scale: 100 });
  });

  it("resizes from any corner with the opposite one fixed and the shape kept", () => {
    for (const x of [-1, 1] as const)
      for (const y of [-1, 1] as const) {
        const r = resizeBox(box, { x, y }, x * 4, y * 10, SPRITE_HEIGHT);
        expect(r.h).toBeGreaterThan(box.h);
        expect(r.aspect).toBe(box.aspect);
        expect(r.cx - (x * widthOf(r)) / 2).toBeCloseTo(box.cx - (x * widthOf(box)) / 2);
        expect(r.cy - (y * r.h) / 2).toBeCloseTo(box.cy - (y * box.h) / 2);
      }
  });

  it("stretches only when asked", () => {
    const r = resizeBox(box, { x: 1, y: 1 }, 10, 0, PICTURE_HEIGHT, true);
    expect(r.h).toBe(box.h);
    expect(r.aspect).toBeGreaterThan(box.aspect);
    expect(pictureGeometry(r, true).ratio).toBeCloseTo(r.aspect, 3);
    expect(pictureGeometry(r, false).ratio).toBeUndefined();
  });

  it("keeps a character's feet in place when made bigger with the buttons", () => {
    expect(placementOfBox(scaleBox(box, 1.5, SPRITE_HEIGHT, "feet"))).toEqual({ x: 40, y: 0, scale: 150 });
  });

  it("never loses anything off screen, and always gives something that can be saved", () => {
    for (const [dx, dy] of [[-900, 0], [900, 0], [0, -900], [0, 900], [900, 900]]) {
      for (const big of [box, scaleBox(box, 99, SPRITE_HEIGHT, "feet"), scaleBox(box, 0.001, SPRITE_HEIGHT, "feet")]) {
        const m = moveBox(big, dx, dy);
        expect(m.cx + widthOf(m) / 2).toBeGreaterThan(0);
        expect(m.cx - widthOf(m) / 2).toBeLessThan(100);
        expect(m.cy + m.h / 2).toBeGreaterThan(0);
        expect(m.cy - m.h / 2).toBeLessThan(100);
        play(placeCharacter(scene(say(A)), A, placementOfBox(m), { kind: "scene" }));
        play(addPicture(scene(say(A)), { ...newPicture(LETTER), ...pictureGeometry(m, true) }, "scene", ""));
      }
    }
  });
});
