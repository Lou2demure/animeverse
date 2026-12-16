import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { NotFoundError } from "@/lib/data/repository";
import { characterInputSchema, imageMetaSchema, scenarioInputSchema, type StoredImageFile } from "@/lib/data/schemas";
import { sniffImage } from "@/lib/utils/image-sniff";

const dir = mkdtempSync(path.join(os.tmpdir(), "av-auth-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const U = "cccccccc-0000-0000-0000-000000000003";
const file = (storagePath: string): StoredImageFile => ({
  storagePath,
  thumbnailPath: null,
  width: 64,
  height: 64,
  contentType: "image/png",
  byteSize: 100,
  hasAlpha: true,
});

describe("schemas", () => {
  it("fills nested defaults and dedupes lists", () => {
    const c = characterInputSchema.parse({ name: " Hikari ", tags: ["a", "a", "b"] });
    expect(c.name).toBe("Hikari");
    expect(c.tags).toEqual(["a", "b"]);
    expect(c.personality.traits).toEqual([]);
    expect(c.defaultRelationship.type).toBe("strangers");
    expect(c.age).toBeNull();
  });

  it("rejects an empty name and unknown relationship types", () => {
    expect(characterInputSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(characterInputSchema.safeParse({ name: "x", defaultRelationship: { type: "soulmates" } }).success).toBe(false);
  });

  it("lets drafts be incomplete but requires essentials when ready", () => {
    expect(scenarioInputSchema.safeParse({ title: "Draft" }).success).toBe(true);
    const r = scenarioInputSchema.safeParse({ title: "Ready", status: "ready" });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["premise", "protagonist", "cast"]));
  });

  it("rejects duplicate cast members and relationships outside the cast", () => {
    const a = "11111111-1111-4111-8111-111111111111";
    const b = "22222222-2222-4222-8222-222222222222";
    expect(scenarioInputSchema.safeParse({ title: "x", cast: [{ characterId: a }, { characterId: a }] }).success).toBe(false);
    expect(
      scenarioInputSchema.safeParse({ title: "x", cast: [{ characterId: a }], npcRelationships: [{ fromCharacterId: a, toCharacterId: b }] }).success,
    ).toBe(false);
    expect(scenarioInputSchema.safeParse({ title: "x", npcRelationships: [{ fromCharacterId: a, toCharacterId: a }] }).success).toBe(false);
  });
});

describe("DemoRepository authoring", () => {
  const repo = new DemoRepository(U, "Aoi", dir);

  it("creates, updates, lists and duplicates characters", async () => {
    const id = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari", folder: "Academy" }));
    await repo.saveCharacter(id, characterInputSchema.parse({ name: "Hikari T.", folder: "Academy" }));
    expect((await repo.getCharacter(id))?.name).toBe("Hikari T.");
    const img1 = await repo.addCharacterImage(id, file(`${U}/${id}/a.png`), imageMetaSchema.parse({ category: "main", label: "a" }));
    const img2 = await repo.addCharacterImage(id, file(`${U}/${id}/b.png`), imageMetaSchema.parse({ category: "outfit", label: "b", outfit: "School Uniform" }));
    expect(img1.isPrimary).toBe(true);
    expect(img2.isPrimary).toBe(false);
    await repo.setPrimaryImage(id, img2.id);
    await repo.deleteCharacterImage(id, img2.id);
    expect((await repo.getCharacter(id))?.images.map((i) => i.isPrimary)).toEqual([true]);
    const [summary] = await repo.listCharacters();
    expect(summary).toMatchObject({ name: "Hikari T.", folder: "Academy", imageCount: 1 });
    const copy = await repo.duplicateCharacter(id);
    expect((await repo.getCharacter(copy))?.name).toBe("Hikari T. (copy)");
    expect((await repo.getCharacter(copy))?.images).toEqual([]);
  });

  it("saves scenarios with cast, cascades character deletes, duplicates as draft", async () => {
    const a = await repo.saveCharacter(null, characterInputSchema.parse({ name: "A" }));
    const b = await repo.saveCharacter(null, characterInputSchema.parse({ name: "B" }));
    const sid = await repo.saveScenario(
      null,
      scenarioInputSchema.parse({
        title: "S",
        status: "ready",
        premise: "p",
        protagonist: { name: "Me", mode: "self" },
        cast: [{ characterId: a }, { characterId: b }],
        npcRelationships: [{ fromCharacterId: a, toCharacterId: b, label: "rival" }],
      }),
    );
    const s = await repo.getScenario(sid);
    expect(s?.protagonistId).toBeTruthy();
    expect((await repo.listScenarios())[0]).toMatchObject({ title: "S", characterCount: 2, status: "ready" });

    await repo.deleteCharacter(b);
    const after = await repo.getScenario(sid);
    expect(after?.cast.map((m) => m.characterId)).toEqual([a]);
    expect(after?.npcRelationships).toEqual([]);

    const dup = await repo.duplicateScenario(sid);
    expect((await repo.getScenario(dup))).toMatchObject({ title: "S (copy)", status: "draft" });
    await repo.deleteScenario(dup);
    expect(await repo.getScenario(dup)).toBeNull();
  });

  it("refuses unknown cast characters and missing records", async () => {
    await expect(
      repo.saveScenario(null, scenarioInputSchema.parse({ title: "x", cast: [{ characterId: "99999999-9999-4999-8999-999999999999" }] })),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.deleteCharacter("99999999-9999-4999-8999-999999999999")).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.saveScenario("99999999-9999-4999-8999-999999999999", scenarioInputSchema.parse({ title: "x" }))).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("sniffImage", () => {
  it("detects by magic bytes, not names", () => {
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))?.mime).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]))?.ext).toBe("jpg");
    expect(sniffImage(new TextEncoder().encode("RIFF0000WEBPxxxx"))?.mime).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });
});
