import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/lib/config/env";
import { DemoRepository } from "@/lib/data/demo-repository";
import { emptyScript } from "@/lib/scripts/format";

describe("story thumbnails (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-thumbs-"));
  const USER = { id: "dddddddd-0000-4000-8000-00000000000d", email: null, isDemo: true };
  const saved = { ...process.env };
  let svc: typeof import("@/lib/services/story-thumbnails");
  let repo: DemoRepository;

  beforeAll(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.DEMO_DATA_DIR = dir;
    resetEnvCache();
    svc = await import("@/lib/services/story-thumbnails");
    repo = new DemoRepository(USER.id, "Thumbs", dir);
  });
  afterAll(() => {
    process.env = saved;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });

  const ctx = () => ({ user: USER, repo });
  const newStory = () => repo.createScript(null, { title: "Morning", description: "", playerName: "You", content: emptyScript() });
  const stored = (key: string) => path.join(dir, "files", "scene-assets", key);
  const thumbOf = async (id: string) => (await repo.getScript(id))!.thumbnailPath;
  const image = async (format: "png" | "jpeg" | "webp", width = 40, height = 60) =>
    new File([new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#c08" } }).toFormat(format).toBuffer())], `cover.${format}`);

  it("starts without one, and accepts PNG, JPG and WebP", async () => {
    const id = await newStory();
    expect(await thumbOf(id)).toBeNull();
    for (const format of ["png", "jpeg", "webp"] as const) {
      const key = await svc.uploadStoryThumbnail(ctx(), id, await image(format));
      expect(key).toMatch(new RegExp(`^${USER.id}/story-thumbnails/[0-9a-f-]{36}\\.webp$`));
      expect(await thumbOf(id)).toBe(key);
      expect((await repo.listScripts()).find((s) => s.id === id)!.thumbnailPath).toBe(key);
    }
  });

  it("shrinks big images without changing their proportions", async () => {
    const key = await svc.uploadStoryThumbnail(ctx(), await newStory(), await image("png", 3000, 1500));
    expect(await sharp(stored(key)).metadata()).toMatchObject({ format: "webp", width: 1280, height: 640 });
  });

  it("clears the old file when replaced or removed, and leaves the script alone", async () => {
    const id = await newStory();
    const first = await svc.uploadStoryThumbnail(ctx(), id, await image("png"));
    const second = await svc.uploadStoryThumbnail(ctx(), id, await image("jpeg"));
    expect([existsSync(stored(first)), existsSync(stored(second))]).toEqual([false, true]);
    // An editor that was open the whole time can still save, and saving keeps the thumbnail.
    expect((await repo.saveScript(id, 1, crypto.randomUUID(), { title: "Renamed", description: "", playerName: "You", content: emptyScript() })).ok).toBe(true);
    expect(await thumbOf(id)).toBe(second);
    await svc.removeStoryThumbnail(ctx(), id);
    expect(await thumbOf(id)).toBeNull();
    expect(existsSync(stored(second))).toBe(false);
  });

  it("keeps the current thumbnail when an upload is refused", async () => {
    const id = await newStory();
    const key = await svc.uploadStoryThumbnail(ctx(), id, await image("png"));
    await expect(svc.uploadStoryThumbnail(ctx(), id, new File(["not an image"], "x.png"))).rejects.toThrow(/supported/);
    await expect(svc.uploadStoryThumbnail(ctx(), crypto.randomUUID(), await image("png"))).rejects.toThrow(/Story/);
    expect(await thumbOf(id)).toBe(key);
    expect(existsSync(stored(key))).toBe(true);
  });

  it("gives a copied story its own file", async () => {
    const id = await newStory();
    const key = await svc.uploadStoryThumbnail(ctx(), id, await image("png"));
    const copy = await newStory();
    await svc.copyStoryThumbnail(ctx(), key, copy);
    const copied = (await thumbOf(copy))!;
    expect(copied).not.toBe(key);
    expect(await repo.deleteScript(id)).toBe(key);
    await svc.removeThumbnailFile(key);
    expect([existsSync(stored(key)), existsSync(stored(copied))]).toEqual([false, true]);
  });
});
