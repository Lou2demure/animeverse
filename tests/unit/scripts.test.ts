import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { characterInputSchema, imageMetaSchema, scenarioInputSchema, type Background, type CharacterImage, type Illustration } from "@/lib/data/schemas";
import { compileScript, lineIndexOf, resumeIndex } from "@/lib/scripts/compile";
import {
  copyScene,
  emptyScript,
  MAX_BLOCK_TEXT,
  newBlock,
  parseScript,
  scriptContentSchema,
  scriptInputSchema,
  ScriptUnreadableError,
  withNames,
  withSpeaker,
  withType,
  type ScriptBlock,
  type ScriptContent,
} from "@/lib/scripts/format";
import { buildVisualCatalog } from "@/lib/visuals/catalog";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const file = (p: string) => ({ storagePath: p, thumbnailPath: `${p}.thumb.webp`, width: 10, height: 10, contentType: "image/png", byteSize: 1, hasAlpha: true });
const img = (id: number, meta: Partial<CharacterImage>) =>
  ({ ...imageMetaSchema.parse({ category: "expression", ...meta }), ...file(`u/c/${id}.png`), id: uuid(id), isPrimary: false, sortOrder: id, createdAt: "", ...meta }) as CharacterImage;

const [HIKARI, REN, MIO, SORA, YUI] = [1, 2, 3, 4, 5].map(uuid);
const [ROOF, BARE] = [10, 11].map(uuid);
const [BG_ROOF, BG_CAFE] = [20, 21].map(uuid);
const ILL = uuid(30);
const [H_MAIN, H_HAPPY, H_POSE] = [100, 101, 102].map(uuid);
const GONE = uuid(999);

const bg = (id: string, name: string): Background => ({ id, name, description: "", category: "custom", timeOfDay: "any", tags: [], createdAt: "", updatedAt: "", ...file(`u/b/${id}.png`) }) as Background;
const catalog = buildVisualCatalog({
  scenario: scenarioInputSchema.parse({
    title: "Academy",
    cast: [HIKARI, REN, MIO, SORA, YUI].map((characterId) => ({ characterId })),
    locations: [
      { id: ROOF, name: "Rooftop", backgroundId: BG_ROOF, isDefault: true },
      { id: BARE, name: "Hallway" },
    ],
    illustrationLinks: [{ illustrationId: ILL, trigger: "custom", condition: "x" }],
  }),
  characters: [
    { id: HIKARI, name: "Hikari", images: [img(100, { category: "main", isPrimary: true, expression: null }), img(101, { expression: "happy" }), img(102, { category: "pose", expression: null, pose: "waving" })] },
    { id: REN, name: "Ren", images: [img(110, { expression: "angry" })] },
    { id: MIO, name: "Mio", images: [] },
    { id: SORA, name: "Sora", images: [] },
    { id: YUI, name: "Yui", images: [] },
  ],
  backgrounds: [bg(BG_ROOF, "Roof at dusk"), bg(BG_CAFE, "Café")],
  illustrations: [{ id: ILL, name: "Confession", description: "", tags: [], characterIds: [], createdAt: "", updatedAt: "", ...file("u/i.png") } as Illustration],
});

let n = 5000;
const say = (characterId: string, text: string, more: Partial<ScriptBlock> = {}): ScriptBlock => ({ id: uuid(n++), type: "dialogue", characterId, text, ...more });
const tell = (text: string, more: Partial<ScriptBlock> = {}): ScriptBlock => ({ id: uuid(n++), type: "narration", text, ...more });
const me = (text: string): ScriptBlock => ({ id: uuid(n++), type: "player", text });
const script = (...scenes: ScriptBlock[][]): ScriptContent => ({ scenes: scenes.map((blocks, i) => ({ id: uuid(n++), name: `Scene ${i + 1}`, blocks })), names: {} });
const play = (c: ScriptContent, name = "You") => compileScript(c, catalog, name);

describe("playing a script", () => {
  it("shows the three block types in the exact order written", () => {
    const { lines, problems } = play(script([tell("Morning."), say(HIKARI, "You're late."), me("Sorry!")], [tell("Later.")]), "Aoi");
    expect(problems).toEqual([]);
    expect(lines.map((l) => [l.line.kind, l.line.speakerName, l.line.content])).toEqual([
      ["narration", null, "Morning."],
      ["dialogue", "Hikari", "You're late."],
      ["player", "Aoi", "Sorry!"],
      ["narration", null, "Later."],
    ]);
    expect(lines.map((l) => l.sceneIndex)).toEqual([0, 0, 0, 1]);
  });

  it("uses the chosen image, else the default one", () => {
    const { lines } = play(script([say(HIKARI, "a", { imageId: H_HAPPY }), say(HIKARI, "b"), say(HIKARI, "c", { imageId: H_POSE })]));
    expect(lines.map((l) => l.stage.characters[0].image?.id)).toEqual([H_HAPPY, H_MAIN, H_POSE]);
    expect(lines[0].line.expression).toBe("happy");
  });

  it("keeps characters on screen until the scene ends, with their last image", () => {
    const { lines } = play(script([say(HIKARI, "a", { imageId: H_HAPPY }), say(REN, "b"), tell("Silence.")], [tell("New scene.")]));
    expect(lines[2].stage.characters.map((c) => [c.name, c.image?.id])).toEqual([
      ["Hikari", H_HAPPY],
      ["Ren", uuid(110)],
    ]);
    expect(new Set(lines[2].stage.characters.map((c) => c.position)).size).toBe(2);
    expect(lines[3].stage.characters).toEqual([]);
  });

  it("fits four characters; the one who has been quiet longest leaves", () => {
    const { lines } = play(script([HIKARI, REN, MIO, SORA, YUI].map((c) => say(c, "hi"))));
    expect(lines[3].stage.characters).toHaveLength(4);
    expect(lines[4].stage.characters.map((c) => c.name)).toEqual(["Ren", "Mio", "Sora", "Yui"]);
    expect(new Set(lines[4].stage.characters.map((c) => c.position)).size).toBe(4);
  });

  it("can set exactly who is on screen, and where", () => {
    const c = script([
      say(HIKARI, "a"),
      tell("Only Ren and Mio now.", { onScreen: [{ characterId: REN, position: "right" }, { characterId: MIO, position: "left" }] }),
      tell("Nobody.", { onScreen: [] }),
    ]);
    const { lines } = play(c);
    expect(lines[1].stage.characters.map((x) => [x.name, x.position])).toEqual([["Ren", "right"], ["Mio", "left"]]);
    expect(lines[2].stage.characters).toEqual([]);
  });

  it("starts at the default location and keeps a background until it changes, across scenes", () => {
    const c = script([tell("a"), tell("b", { background: { kind: "background", id: BG_CAFE } })], [tell("c")], [tell("d")]);
    c.scenes[2].background = { kind: "location", id: ROOF };
    const { lines } = play(c);
    expect(lines.map((l) => l.stage.background.id)).toEqual([BG_ROOF, BG_CAFE, BG_CAFE, BG_ROOF]);
    expect(lines.map((l) => l.stage.locationName)).toEqual(["Rooftop", null, null, "Rooftop"]);
  });

  it("skips empty blocks but keeps what they set up", () => {
    const c = script([tell("  ", { background: { kind: "background", id: BG_CAFE } }), say(REN, ""), tell("Hello.")]);
    const { lines, blocks } = play(c);
    expect(blocks).toHaveLength(3);
    expect(lines).toHaveLength(1);
    expect(lines[0].stage.background.id).toBe(BG_CAFE);
    expect(lines[0].stage.characters.map((x) => x.name)).toEqual(["Ren"]);
  });

  it("shows an illustration for its own block only", () => {
    const { lines } = play(script([tell("a", { illustrationId: ILL }), tell("b")]));
    expect(lines.map((l) => l.stage.illustration?.id ?? null)).toEqual([ILL, null]);
  });

  it("still plays when art, a background or a character was deleted, and says so", () => {
    const c = script([
      say(HIKARI, "a", { imageId: GONE }),
      say(GONE, "b"),
      tell("c", { background: { kind: "background", id: GONE }, illustrationId: GONE, onScreen: [{ characterId: GONE }] }),
    ]);
    c.names = { [GONE]: "Akane" };
    const { lines, problems } = play(c);
    expect(lines).toHaveLength(3);
    expect(lines[0].stage.characters[0].image?.id).toBe(H_MAIN);
    expect(lines[1].line.speakerName).toBe("Akane");
    expect(lines[2].stage.background.id).toBe(BG_ROOF);
    expect(problems.map((p) => p.message).join(" ")).toMatch(/image chosen for Hikari[^]*Akane was deleted[^]*background chosen here[^]*illustration/);
  });

  it("says when nobody was chosen for a line", () => {
    const { problems } = play(script([{ id: uuid(n++), type: "dialogue", text: "Who am I?" }]));
    expect(problems[0].message).toBe("Choose who says this line.");
  });

  it("opens at the saved place, or at the next line when that block is empty", () => {
    const c = script([tell("a"), tell(""), tell("b")]);
    const [a, empty, b] = c.scenes[0].blocks.map((x) => x.id);
    const compiled = play(c);
    expect([a, empty, b, GONE].map((id) => lineIndexOf(compiled, id))).toEqual([0, 1, 1, 0]);
    expect(resumeIndex(compiled, { blockId: b, finished: false })).toBe(1);
    expect(resumeIndex(compiled, { blockId: b, finished: true })).toBe(0);
    expect(resumeIndex(compiled, { blockId: GONE, finished: false })).toBe(0);
  });
});

describe("editing blocks", () => {
  it("drops what a new type or speaker can't use", () => {
    const b = say(HIKARI, "Hi", { imageId: H_HAPPY, voiceClipId: uuid(77), background: { kind: "location", id: ROOF } });
    expect(withType(b, "narration")).toEqual({ id: b.id, type: "narration", text: "Hi", background: b.background });
    expect(withType(withType(b, "narration"), "dialogue", REN)).toMatchObject({ type: "dialogue", characterId: REN, text: "Hi" });
    const other = withSpeaker(b, REN);
    expect(other.characterId).toBe(REN);
    expect(other).not.toHaveProperty("imageId");
    expect(other).not.toHaveProperty("voiceClipId");
    expect(withSpeaker(b, HIKARI)).toBe(b);
  });

  it("copies a scene with new ids, so the copy is valid in the same story", () => {
    const c = script([say(HIKARI, "a"), tell("b")]);
    const copy = copyScene(c.scenes[0]);
    expect(copy.blocks.map((b) => b.text)).toEqual(["a", "b"]);
    expect(scriptContentSchema.safeParse({ ...c, scenes: [...c.scenes, copy] }).success).toBe(true);
    expect(scriptContentSchema.safeParse({ ...c, scenes: [...c.scenes, c.scenes[0]] }).success).toBe(false);
  });

  it("remembers the name of a character that was deleted", () => {
    const c = { ...script([say(HIKARI, "a"), say(GONE, "b")]), names: { [GONE]: "Akane", [MIO]: "unused" } };
    expect(withNames(c, [{ id: HIKARI, name: "Hikari T." }]).names).toEqual({ [HIKARI]: "Hikari T.", [GONE]: "Akane" });
  });

  it("checks what is saved", () => {
    const base = { title: " ", description: "", playerName: "  ", content: emptyScript() };
    expect(scriptInputSchema.parse(base)).toMatchObject({ title: "Untitled story", playerName: "You" });
    expect(scriptInputSchema.safeParse({ ...base, content: { scenes: [], names: {} } }).success).toBe(false);
    const long = emptyScript();
    long.scenes[0].blocks.push({ ...newBlock("narration"), text: "x".repeat(MAX_BLOCK_TEXT + 1) });
    expect(scriptInputSchema.safeParse({ ...base, content: long }).success).toBe(false);
  });
});

describe("saving scripts", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-scripts-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const repo = new DemoRepository("5c417700-0000-4000-8000-000000000001", "Aoi", dir);
  const [WINDOW_A, WINDOW_B] = [uuid(801), uuid(802)];
  let scenarioId = "";
  let id = "";
  const input = (text: string) => {
    const content = emptyScript();
    content.scenes[0].blocks.push({ ...newBlock("narration"), text });
    return scriptInputSchema.parse({ title: "Festival", description: "One night", playerName: "Rin", content });
  };

  beforeAll(async () => {
    const hikari = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari" }));
    scenarioId = await repo.saveScenario(null, scenarioInputSchema.parse({ title: "Seiran", cast: [{ characterId: hikari }] }));
    id = await repo.createScript(scenarioId, input("One"));
  });

  it("reads back exactly what was saved", async () => {
    const wanted = input("Two");
    expect(await repo.saveScript(id, 1, WINDOW_A, wanted)).toMatchObject({ ok: true, revision: 2 });
    const back = parseScript((await repo.getScript(id))!);
    expect(back).toMatchObject({ title: "Festival", description: "One night", playerName: "Rin", scenarioId, revision: 2 });
    expect(back.content).toEqual(wanted.content);
    expect(await repo.listScripts()).toEqual([expect.objectContaining({ id, title: "Festival", scenarioTitle: "Seiran", sceneCount: 1, blockCount: 1 })]);
  });

  it("never overwrites a newer save from another window", async () => {
    expect(await repo.saveScript(id, 1, WINDOW_B, input("Stale"))).toEqual({ ok: false, revision: 2, sameEditor: false });
    expect(await repo.saveScript(id, 1, WINDOW_A, input("Stale"))).toEqual({ ok: false, revision: 2, sameEditor: true });
    expect(JSON.stringify((await repo.getScript(id))!.content)).toContain("Two");
  });

  it("remembers the reading position without touching the script", async () => {
    const before = (await repo.getScript(id))!;
    await repo.saveScriptPosition(id, { blockId: uuid(1), finished: false });
    const after = (await repo.getScript(id))!;
    expect(after.revision).toBe(before.revision);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(parseScript(after).position).toEqual({ blockId: uuid(1), finished: false });
  });

  it("refuses a script it can't read instead of emptying it", async () => {
    const stored = (await repo.getScript(id))!;
    expect(() => parseScript({ ...stored, content: { scenes: "?" } })).toThrow(ScriptUnreadableError);
    expect(() => parseScript({ ...stored, formatVersion: 99 })).toThrow(/newer version/);
  });

  it("keeps the story when its scenario is deleted, and other users can't see it", async () => {
    await repo.deleteScenario(scenarioId);
    expect((await repo.getScript(id))!.scenarioId).toBeNull();
    const other = new DemoRepository("5c417700-0000-4000-8000-000000000002", "Eve", dir);
    expect(await other.getScript(id)).toBeNull();
    await repo.deleteScript(id);
    expect(await repo.getScript(id)).toBeNull();
    await expect(repo.saveScript(id, 2, WINDOW_A, input("Ghost"))).rejects.toThrow(/not found/i);
  });
});
