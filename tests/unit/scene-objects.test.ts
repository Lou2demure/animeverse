import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/lib/config/env";
import { DemoRepository } from "@/lib/data/demo-repository";
import { isInLibrary, SCENE_ONLY_TAG } from "@/lib/data/schemas";
import { angleTo, covers, pictureGeometry, pointOn, resizeBox, startFor, turnBox, widthOf, type Box } from "@/lib/scripts/arrange";
import { loadScriptAssets } from "@/lib/scripts/catalog";
import { compileScript } from "@/lib/scripts/compile";
import { emptyScript, newBlock, scriptContentSchema, type ScriptContent } from "@/lib/scripts/format";
import { saveObjectToLibrary, uploadLibraryAsset, uploadSceneObject } from "@/lib/services/assets";

const limits = { min: 3, max: 400 };
const box = (more: Partial<Box> = {}): Box => ({ cx: 50, cy: 50, h: 40, aspect: 2, ...more });

describe("turning objects", () => {
  it("snaps to straight, keeps angles between -180 and 180, and keeps the centre", () => {
    expect(turnBox(box(), 2).rotation).toBe(0);
    expect(turnBox(box(), 91.5).rotation).toBe(90);
    expect(turnBox(box(), 200).rotation).toBe(-160);
    expect(turnBox(box(), -179).rotation).toBe(180);
    expect(turnBox(box(), 47)).toMatchObject({ cx: 50, cy: 50, rotation: 47 });
  });

  it("knows where corners went and what lies under the pointer, on a stage that isn't square", () => {
    const up = box({ rotation: 90 }); // 80 wide and 40 high, stood on its side
    const corner = pointOn(up, -1, -1); // top left is now top right
    expect(corner.x).toBeCloseTo(50 + 20 * (9 / 16));
    expect(corner.y).toBeCloseTo(10);
    expect(covers(up, 50, 15)).toBe(true);
    expect(covers(up, 70, 50)).toBe(false);
    expect(covers(box(), 70, 50)).toBe(true);
    expect(angleTo(box(), 50, 0)).toBeCloseTo(0);
    expect(angleTo(box(), 90, 50)).toBeCloseTo(90);
  });

  it("resizes along its own sides, with the opposite corner staying put", () => {
    for (const rotation of [0, 30, 90, -135]) {
      const b = box({ rotation });
      const fixed = pointOn(b, -1, -1);
      const from = pointOn(b, 1, 1);
      // Straight away from the fixed corner
      const next = resizeBox(b, { x: 1, y: 1 }, (from.x - fixed.x) * 0.25, (from.y - fixed.y) * 0.25, limits);
      expect(next.h).toBeCloseTo(50);
      expect(next.rotation).toBe(rotation);
      expect(pointOn(next, -1, -1).x).toBeCloseTo(fixed.x);
      expect(pointOn(next, -1, -1).y).toBeCloseTo(fixed.y);
    }
  });

  it("starts wide art small enough to fit, and saves the angle only when there is one", () => {
    expect(startFor(1).height).toBe(50);
    expect(widthOf({ cx: 0, cy: 0, h: startFor(6).height, aspect: 6 })).toBeCloseTo(60, 0);
    expect(pictureGeometry(box(), false).rotation).toBeUndefined();
    expect(pictureGeometry(box({ rotation: 12.345 }), false).rotation).toBe(12.3);
  });
});

describe("images put straight onto a scene (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-objects-"));
  const user = { id: "eeeeeeee-0000-4000-8000-00000000000a", email: null, isDemo: true } as never;
  const repo = new DemoRepository("eeeeeeee-0000-4000-8000-00000000000a", "Aoi", dir);
  const ctx = { user, repo };
  const png = (name: string) => new File([readFileSync(path.join(process.cwd(), "tests/fixtures", name))], name, { type: "image/png" });
  const before = process.env.DEMO_DATA_DIR;
  beforeAll(() => {
    process.env.DEMO_DATA_DIR = dir;
    process.env.DEMO_MODE = "true";
    resetEnvCache();
  });
  afterAll(() => {
    process.env.DEMO_DATA_DIR = before;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });
  const stored = () => readdirSync(dir, { recursive: true }).filter((f) => /illustrations.*\.png$/.test(String(f))).length;

  it("stores the same picture once, outside the library until it is saved there", async () => {
    const ball = await uploadSceneObject(ctx, png("basketball.png"), "Ball");
    const again = await uploadSceneObject(ctx, png("basketball.png"), "Another name");
    expect(again.id).toBe(ball.id);
    expect(stored()).toBe(1);
    expect(isInLibrary(ball)).toBe(false);
    await saveObjectToLibrary(ctx, ball.id);
    await saveObjectToLibrary(ctx, ball.id); // twice is fine
    const [kept] = await repo.listLibraryAssets("illustration");
    expect(kept).toMatchObject({ id: ball.id, name: "Ball", tags: [] });
    expect((await uploadSceneObject(ctx, png("basketball.png"), "Third")).id).toBe(ball.id);
    await expect(uploadSceneObject(ctx, png("not-an-image.png"), "x")).rejects.toThrow(/Only PNG/);
  });

  it("is only loaded where it is used", async () => {
    const other = await uploadSceneObject(ctx, png("hikari.png"), "Poster");
    const mine = await uploadLibraryAsset(ctx, "illustration", png("rooftop.png"), {});
    const content: ScriptContent = emptyScript([]);
    const illustrations = async (c: ScriptContent, editing: boolean) => (await loadScriptAssets(repo, { scenarioId: null, content: c }, { editing })).catalog.illustrations.map((i) => i.id);
    expect(await illustrations(content, false)).toEqual([]);
    expect(await illustrations(content, true)).toContain(mine.id);
    expect(await illustrations(content, true)).not.toContain(other.id);
    const used: ScriptContent = { ...content, scenes: [{ ...content.scenes[0], pictures: [{ id: crypto.randomUUID(), illustrationId: other.id, x: 20, y: 30, height: 25, rotation: -15 }], blocks: [{ ...newBlock("narration"), text: "A poster." }] }] };
    expect(await illustrations(used, false)).toEqual([other.id]);

    // What the editor saves is what the player gets
    expect(scriptContentSchema.parse(JSON.parse(JSON.stringify(used)))).toEqual(used);
    const { catalog } = await loadScriptAssets(repo, { scenarioId: null, content: used });
    expect(compileScript(used, catalog, "You").lines[0].stage.pictures).toEqual([expect.objectContaining({ illustrationId: other.id, name: "Poster", x: 20, y: 30, height: 25, rotation: -15, ratio: null })]);
  });

  it("never leaves the reserved tag on something in the library", () => {
    expect(isInLibrary({ tags: ["ball"] })).toBe(true);
    expect(isInLibrary({ tags: ["ball", SCENE_ONLY_TAG] })).toBe(false);
  });
});
