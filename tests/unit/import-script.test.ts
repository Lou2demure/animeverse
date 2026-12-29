import { describe, expect, it } from "vitest";
import { compileScript } from "@/lib/scripts/compile";
import { emptyScript, MAX_BLOCK_TEXT, newBlock, newScene, scriptContentSchema, withSpeaker, type ScriptContent } from "@/lib/scripts/format";
import { alreadyImported, applyFix, applyImport, IMPORT_EXAMPLE, importLimit, matchSpeakers, parseImport, planScenes, undoImport, unresolvedSpeakers, type SpeakerChoices } from "@/lib/scripts/import";
import { EMPTY_CATALOG } from "@/lib/visuals/catalog";

const KOBATO = { id: "11111111-1111-4111-8111-111111111111", name: "Kobato" };
const KEI = { id: "22222222-2222-4222-8222-222222222222", name: "Kei" };
const HINA = { id: "33333333-3333-4333-8333-333333333333", name: "Hina  Sato" };
const LIB = [KOBATO, KEI, HINA];
const NAMES = LIB.map((c) => c.name);
const parse = (t: string) => parseImport(t, NAMES);
const flat = (t: string) => parse(t).scenes.flatMap((s) => s.blocks.map((b) => [b.type, b.name, b.text]));

function run(text: string, content: ScriptContent = emptyScript(), choices: SpeakerChoices = {}, current = content.scenes[0].id) {
  const parsed = parse(text);
  const matches = matchSpeakers(parsed, LIB);
  return applyImport(content, parsed, planScenes(parsed, content, current), matches, choices);
}
const shape = (c: ScriptContent) => c.scenes.map((s) => [s.name, ...s.blocks.map((b) => `${b.type}:${LIB.find((x) => x.id === b.characterId)?.name ?? ""}:${b.text}`)]);

describe("reading a script", () => {
  it("makes the three blocks from the brief, in order", () => {
    const p = parse("[Character] Kobato: Hello, how's it going?\n[Scene Narration] Her eyes light up as she waves hello.\n[Character] Kei: It's going good.");
    expect(p.scenes).toHaveLength(1);
    expect(p.scenes[0].blocks.map((b) => [b.type, b.name, b.text])).toEqual([
      ["dialogue", "Kobato", "Hello, how's it going?"],
      ["narration", null, "Her eyes light up as she waves hello."],
      ["dialogue", "Kei", "It's going good."],
    ]);
    expect(p.issues).toEqual([]);
    expect(p.counts).toEqual({ dialogue: 2, narration: 1, player: 0, blocks: 3, scenes: 1 });
  });

  it("the example in the import window is itself valid", () => {
    const p = parse(IMPORT_EXAMPLE);
    expect(p.issues).toEqual([]);
    expect(p.counts).toMatchObject({ scenes: 2, dialogue: 2, narration: 1, player: 1 });
  });

  it("keeps paragraphs, line breaks, colons and brackets inside the text", () => {
    expect(flat("[Scene Narration] First.\n\nSecond paragraph.\nSame paragraph.\n\n\n[Character] Kei: Meet me at 10:30: sharp [please].\n")).toEqual([
      ["narration", null, "First.\n\nSecond paragraph.\nSame paragraph."],
      ["dialogue", "Kei", "Meet me at 10:30: sharp [please]."],
    ]);
  });

  it("reads Windows line ends, bold marks, lists, full-width marks and any letter case", () => {
    expect(flat("**[character] Kobato:** Hi\r\n- [PLAYER] Hey\r\n2. [scene  narration] Rain.\r\n【Character】 Kei：Yo\r\n**[Character]** Kobato: Bye")).toEqual([
      ["dialogue", "Kobato", "Hi"],
      ["player", null, "Hey"],
      ["narration", null, "Rain."],
      ["dialogue", "Kei", "Yo"],
      ["dialogue", "Kobato", "Bye"],
    ]);
  });

  it("puts small slips right and says so", () => {
    for (const [line, want] of [
      ["[Charcter] Kobato: Hi", ["dialogue", "Kobato", "Hi"]],
      ["[Kobato] Hi", ["dialogue", "Kobato", "Hi"]],
      ["[Scene Naration] Rain.", ["narration", null, "Rain."]],
    ] as const) {
      const p = parse(line);
      expect(p.scenes[0].blocks.map((b) => [b.type, b.name, b.text])).toEqual([want]);
      expect(p.issues.map((i) => i.kind)).toEqual(["note"]);
    }
    expect(flat("[Character: Kobato] Hi")).toEqual([["dialogue", "Kobato", "Hi"]]);
    expect(flat("[Character]\nKobato: Hi")).toEqual([["dialogue", "Kobato", "Hi"]]);
    expect(flat("[Character] Kobato:\nHi there")).toEqual([["dialogue", "Kobato", "Hi there"]]);
    expect(flat("[Scene Narration: It rains.]")).toEqual([["narration", null, "It rains."]]);
    const lost = parse("[Character] Kobato: Hi [Character] Kei: Yo [Scene Narration] Rain.");
    expect(lost.counts).toMatchObject({ dialogue: 2, narration: 1 });
    expect(lost.issues).toHaveLength(1);
  });

  it("reads headings in the ways people write them", () => {
    for (const h of ["[Scene: School Rooftop]", "[scene:School Rooftop]", "[Scene] School Rooftop", "[Scene School Rooftop]", "[Scene 2: School Rooftop]", "**[Scene: School Rooftop]**"]) {
      expect(parse(`${h}\n[Player] Hi`).scenes.map((s) => s.name), h).toEqual(["School Rooftop"]);
    }
  });

  it("explains text that can't become a block, with fixes that work, and still reads the rest", () => {
    const text = "Once upon a time\nthere was a girl.\n\n[Character] Kobato: Hi\nKei: Hello yourself\n[Rin] Hey!\n[Player]";
    const p = parse(text);
    expect(p.issues.map((i) => [i.line, i.kind])).toEqual([[1, "error"], [5, "warning"], [6, "warning"], [7, "error"]]);
    let fixed = text;
    fixed = applyFix(fixed, 1, p.issues[0].fixes[0].line);
    fixed = applyFix(fixed, 5, p.issues[1].fixes[0].line);
    fixed = applyFix(fixed, 6, p.issues[2].fixes[0].line);
    fixed = applyFix(fixed, 7, "[Player] Hm.");
    expect(parse(fixed).issues).toEqual([]);
    expect(flat(fixed)).toEqual([
      ["narration", null, "Once upon a time\nthere was a girl."],
      ["dialogue", "Kobato", "Hi"],
      ["dialogue", "Kei", "Hello yourself"],
      ["dialogue", "Rin", "Hey!"],
      ["player", null, "Hm."],
    ]);
  });

  it("never guesses a speaker when the colon is missing", () => {
    const p = parse("[Character] Kei told me everything");
    expect(p.scenes[0].blocks[0]).toMatchObject({ type: "dialogue", name: null, text: "Kei told me everything" });
    expect(p.issues[0].kind).toBe("warning");
    expect(p.issues[0].fixes[0].line).toBe("[Character] Kei: told me everything");
  });

  it("splits text that is too long for a block without losing any of it", () => {
    const sentence = "The rain kept falling on the empty courtyard. ";
    const long = sentence.repeat(60).trim();
    const p = parse(`[Scene Narration] ${long}`);
    const texts = p.scenes[0].blocks.map((b) => b.text);
    expect(texts.length).toBeGreaterThan(2);
    expect(texts.every((t) => t.length <= MAX_BLOCK_TEXT && t.endsWith("."))).toBe(true);
    expect(texts.join(" ")).toBe(long);
    expect(parse(`[Player] ${"あ".repeat(2500)}`).scenes[0].blocks.map((b) => b.text).join("")).toHaveLength(2500);
  });

  it("reads a very large script quickly", () => {
    const t0 = performance.now();
    const p = parse(Array.from({ length: 3000 }, (_, i) => `[Character] ${i % 2 ? "Kei" : "Kobato"}: Line ${i}`).join("\n\n"));
    expect(p.counts.blocks).toBe(3000);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

describe("recognising characters", () => {
  it("ignores letter case and spacing", () => {
    const m = matchSpeakers(parse("[Character] KOBATO: a\n[Character]  kobato : b\n[Character] hina sato: c"), LIB);
    expect(m.map((x) => [x.characterId, x.count])).toEqual([[KOBATO.id, 2], [HINA.id, 1]]);
  });

  it("never picks a character that isn't an exact match; it only suggests", () => {
    const m = matchSpeakers(parse("[Character] Hina: a\n[Character] Kobatoo: b\n[Character] Rin: c"), LIB);
    expect(m.map((x) => x.characterId)).toEqual([null, null, null]);
    expect(m.map((x) => x.suggestions)).toEqual([[HINA.id], [KOBATO.id], []]);
    expect(unresolvedSpeakers(m, { hina: { characterId: HINA.id }, kobatoo: "player" }).map((x) => x.name)).toEqual(["Rin"]);
  });

  it("asks when two characters share a name", () => {
    const twin = { id: "44444444-4444-4444-8444-444444444444", name: "kei" };
    const [m] = matchSpeakers(parse("[Character] Kei: a"), [...LIB, twin]);
    expect(m).toMatchObject({ characterId: null, ambiguous: true, suggestions: [KEI.id, twin.id] });
  });

  it("uses the creator's choices, and leaves a speaker open with the script's name as a reminder", () => {
    const text = "[Character] Hina: a\n[Character] Me: b\n[Character] Rin: c";
    const { content } = run(text, emptyScript(), { hina: { characterId: HINA.id }, me: "player", rin: "empty" });
    expect(content.scenes[0].blocks.map((b) => [b.type, b.characterId, b.speakerHint])).toEqual([
      ["dialogue", HINA.id, undefined],
      ["player", undefined, undefined],
      ["dialogue", undefined, "Rin"],
    ]);
    const { problems } = compileScript(content, EMPTY_CATALOG, "You");
    expect(problems.some((p) => p.message.includes("“Rin”"))).toBe(true);
    expect(withSpeaker(content.scenes[0].blocks[2], KEI.id)).not.toHaveProperty("speakerHint");
  });
});

describe("putting it into the story", () => {
  const TWO = "[Scene: School Classroom]\n[Character] Kobato: Good morning!\n[Scene Narration] The classroom is unusually quiet.\n[Character] Kei: Did something happen?\n[Scene: School Rooftop]\n[Character] Kobato: I wanted to talk to you.";

  it("makes the scenes; an untouched first scene takes the first heading", () => {
    const { content, sceneId } = run(TWO);
    expect(shape(content)).toEqual([
      ["School Classroom", "dialogue:Kobato:Good morning!", "narration::The classroom is unusually quiet.", "dialogue:Kei:Did something happen?"],
      ["School Rooftop", "dialogue:Kobato:I wanted to talk to you."],
    ]);
    expect(sceneId).toBe(content.scenes[0].id);
    expect(scriptContentSchema.safeParse(content).success).toBe(true);
  });

  it("adds to what is there: leading lines to the open scene, known headings to their scene, others at the end", () => {
    const start: ScriptContent = { scenes: [newScene("Opening", [{ ...newBlock("narration"), text: "Old." }]), newScene("school  rooftop", [{ ...newBlock("player"), text: "Older." }])], names: {} };
    const { content } = run(`[Player] First.\n${TWO}`, start);
    expect(shape(content)).toEqual([
      ["Opening", "narration::Old.", "player::First."],
      ["school  rooftop", "player::Older.", "dialogue:Kobato:I wanted to talk to you."],
      ["School Classroom", "dialogue:Kobato:Good morning!", "narration::The classroom is unusually quiet.", "dialogue:Kei:Did something happen?"],
    ]);
    expect(start.scenes[0].blocks).toHaveLength(1); // the original is untouched
    const parsed = parse(TWO);
    expect(planScenes(parsed, start, start.scenes[0].id, new Set([5]))[1]).toEqual({ kind: "new" });
  });

  it("keeps the order when a scene comes back later", () => {
    const { content } = run("[Scene: A]\n[Player] 1\n[Scene: B]\n[Player] 2\n[Scene: a]\n[Player] 3");
    expect(shape(content)).toEqual([["A", "player::1"], ["B", "player::2"], ["a", "player::3"]]);
  });

  it("can be undone, and keeps what was written afterwards", () => {
    const before = emptyScript();
    const done = run(TWO, before);
    expect(undoImport(done.content, done)).toEqual(before);
    const own = { ...newBlock("player"), text: "Mine." };
    const later = { ...done.content, scenes: done.content.scenes.map((s, i) => (i === 1 ? { ...s, blocks: [...s.blocks, own] } : s)) };
    expect(shape(undoImport(later, done))).toEqual([["Scene 1"], ["School Rooftop", "player::Mine."]]);
  });

  it("notices a script that was imported before", () => {
    const { content } = run(TWO);
    expect(alreadyImported(parse(TWO), content)).toBe(true);
    expect(alreadyImported(parse(TWO.replace("Good morning!", "Morning!")), content)).toBe(false);
    expect(alreadyImported(parse(TWO), emptyScript())).toBe(false);
    expect(alreadyImported(parse(""), content)).toBe(false);
  });

  it("refuses more than a story can hold", () => {
    const c = emptyScript();
    const many = parse(Array.from({ length: 100 }, (_, i) => `[Scene: S${i}]\n[Player] x`).join("\n"));
    expect(importLimit(many, planScenes(many, c, c.scenes[0].id), c)).toBeNull();
    const tooMany = parse(Array.from({ length: 102 }, (_, i) => `[Scene: S${i}]\n[Player] x`).join("\n"));
    expect(importLimit(tooMany, planScenes(tooMany, c, c.scenes[0].id), c)).toMatch(/100 scenes/);
  });
});
