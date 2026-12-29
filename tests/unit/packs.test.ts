import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { NotFoundError } from "@/lib/data/repository";
import { assetPackInputSchema, characterInputSchema, libraryMetaSchema, type StoredImageFile } from "@/lib/data/schemas";

const dir = mkdtempSync(path.join(os.tmpdir(), "av-packs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (p: string): StoredImageFile => ({ storagePath: p, thumbnailPath: null, width: 10, height: 10, contentType: "image/png", byteSize: 10, hasAlpha: false });

describe("asset pack schema", () => {
  it("dedupes items and requires a name", () => {
    const id = crypto.randomUUID();
    expect(assetPackInputSchema.parse({ name: "P", items: [{ kind: "background", id }, { kind: "background", id }] }).items).toHaveLength(1);
    expect(assetPackInputSchema.safeParse({ name: " " }).success).toBe(false);
    expect(assetPackInputSchema.safeParse({ name: "P", items: [{ kind: "music", id }] }).success).toBe(false);
  });
});

describe("asset packs (demo store)", () => {
  const repo = new DemoRepository("eeeeeeee-0000-4000-8000-000000000005", "Aoi", dir);

  it("saves, cascades on asset delete", async () => {
    const hikari = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari", defaultRelationship: { type: "rivals" } }));
    const ren = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Ren" }));
    const roof = await repo.addLibraryAsset("background", file("u/bg/1.png"), libraryMetaSchema.background.parse({ name: "Rooftop", description: "Windy" }));
    const cafe = await repo.addLibraryAsset("background", file("u/bg/2.png"), libraryMetaSchema.background.parse({ name: "Cafe" }));
    const ill = await repo.addLibraryAsset(
      "illustration",
      file("u/ill/1.png"),
      libraryMetaSchema.illustration.parse({ name: "Confession", description: "Hikari confesses at sunset", characterIds: [hikari, ren] }),
    );

    // unknown asset ids are rejected
    await expect(repo.saveAssetPack(null, assetPackInputSchema.parse({ name: "Bad", items: [{ kind: "character", id: crypto.randomUUID() }] }))).rejects.toBeInstanceOf(NotFoundError);

    const packId = await repo.saveAssetPack(
      null,
      assetPackInputSchema.parse({
        name: "School",
        items: [
          { kind: "character", id: hikari },
          { kind: "background", id: roof.id },
          { kind: "background", id: cafe.id },
          { kind: "illustration", id: ill.id },
        ],
      }),
    );
    expect((await repo.getAssetPack(packId))?.items).toHaveLength(4);

    // deleting an asset removes it from the pack
    await repo.deleteLibraryAsset("background", cafe.id);
    expect((await repo.getAssetPack(packId))?.items).toHaveLength(3);

    // deleting the pack leaves the assets alone
    await repo.deleteAssetPack(packId);
    expect(await repo.getAssetPack(packId)).toBeNull();
    expect(await repo.getCharacter(hikari)).not.toBeNull();
    expect((await repo.listLibraryAssets("background")).map((b) => b.id)).toEqual([roof.id]);
    await expect(repo.deleteAssetPack(packId)).rejects.toBeInstanceOf(NotFoundError);
  });
});
