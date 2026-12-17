import { EMPTY_LOCATION_AUDIO } from "@/lib/audio/schemas";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { characterInputSchema, scenarioInputSchema } from "@/lib/data/schemas";
import { applyDeltaToState, MAX_RELATIONSHIP_STEP, validateTurn } from "@/lib/story/delta";
import { mentionedIn, rankMemories, stem } from "@/lib/story/memory";
import { localRetriever, retrieveMemories, type MemoryRetriever } from "@/lib/story/retrieval";
import type { TurnOutput } from "@/lib/story/narrate";
import { initialRelationship, rewindTo, StoryConflictError, takeSnapshot, type StoryMemory, type StoryState } from "@/lib/story/types";
import { toPlayView } from "@/lib/story/view";
import { buildRecap } from "@/lib/story/recap";
import { CONSOLIDATION, fallbackSummary, pickConsolidation, toConsolidation, validConsolidation } from "@/lib/story/consolidate";
import { buildVisualCatalog, type VisualCatalog } from "@/lib/visuals/catalog";

process.env.AI_PROVIDER = "mock";
process.env.DEMO_MODE = "true";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const L = "33333333-3333-4333-8333-333333333333";

function mem(p: Partial<StoryMemory>): StoryMemory {
  return { id: crypto.randomUUID(), characterId: A, type: "experience", content: "x", importance: 3, epistemic: "witnessed", aboutProtagonist: true, keywords: [], turn: 1, ...p };
}

function baseState(): StoryState {
  return {
    session: {
      id: "s1",
      scenarioId: null,
      title: "T",
      status: "active",
      turn: 2,
      locationId: L,
      runningSummary: "",
      stage: null,
      shownIllustrationIds: [],
      pendingChoices: ["a", "b"],
      createdAt: "",
      lastPlayedAt: "",
    },
    snapshot: {
      scenarioId: "x",
      title: "T",
      premise: "",
      setting: "",
      worldBuilding: "",
      openingSituation: "",
      initialConflict: "",
      tone: "",
      pacing: "balanced",
      genres: [],
      worldFacts: [],
      locations: [{ id: L, name: "Rooftop", description: "", backgroundId: null, isDefault: true, characterDisplay: {}, audio: EMPTY_LOCATION_AUDIO }],
      illustrationLinks: [],
      protagonist: { mode: "self", name: "Aoi", pronouns: "", age: null, appearance: "", personality: "", backstory: "" } as never,
      cast: [
        { characterId: A, name: "Hikari", role: "main", relationshipToProtagonist: "rivals", relationshipNotes: "", presentAtStart: true, sheet: "", secrets: ["s"] },
        { characterId: B, name: "Ren", role: "supporting", relationshipToProtagonist: "friends", relationshipNotes: "", presentAtStart: false, sheet: "", secrets: [] },
      ],
      npcRelationships: [],
    },
    messages: [],
    characters: [
      { characterId: A, isPresent: true, mood: "", outfit: null },
      { characterId: B, isPresent: false, mood: "", outfit: null },
    ],
    relationships: [initialRelationship(A, "rivals"), initialRelationship(B, "friends")],
    flags: {},
    consequences: [{ id: "q1", description: "Ren hears about it", triggerCondition: "", earliestTurn: 3, status: "pending" }],
    memories: [],
    events: [],
    chapters: [{ index: 1, title: "", summary: "", status: "active", startedTurn: 1 }],
    npcRelationships: [],
  };
}

function catalogFor(state: StoryState): VisualCatalog {
  return buildVisualCatalog({
    scenario: { locations: state.snapshot.locations, illustrationLinks: [], cast: state.snapshot.cast.map((c) => ({ ...c })) },
    characters: state.snapshot.cast.map((c) => ({ id: c.characterId, name: c.name, images: [] })),
    backgrounds: [],
    illustrations: [],
  });
}

function output(p: Partial<Omit<TurnOutput, "state">> & { state?: Partial<TurnOutput["state"]> }): TurnOutput {
  return {
    beats: p.beats ?? [{ kind: "narration", speaker: null, text: "Wind.", expression: null }],
    visual: p.visual ?? { location: null, background: null, characters: [], illustration: null },
    choices: p.choices ?? [{ text: "One" }, { text: "Two" }],
    state: {
      relationshipChanges: [],
      npcRelationshipChanges: [],
      knowledge: [],
      memories: [],
      event: null,
      flags: [],
      scheduleConsequences: [],
      firedConsequences: [],
      entering: [],
      leaving: [],
      agendas: [],
      moods: [],
      summary: null,
      chapterEnd: null,
      ending: null,
      ...p.state,
    },
  };
}

describe("rankMemories", () => {
  it("prefers important, recent, relevant memories and caps per character", () => {
    const ms = [
      ...Array.from({ length: 8 }, (_, i) => mem({ content: `minor ${i}`, importance: 2, turn: 1 })),
      mem({ content: "She promised to meet on the rooftop", importance: 7, keywords: ["rooftop", "promise"], turn: 1 }),
      mem({ characterId: B, content: "Ren lent an umbrella", importance: 4, turn: 5 }),
    ];
    const out = rankMemories(ms, { turn: 6, presentIds: [A], input: "Meet me on the rooftop" }, { total: 6, perCharacter: 3 });
    expect(out[0].content).toMatch(/rooftop/);
    expect(out.filter((m) => m.characterId === A)).toHaveLength(3);
    expect(out.some((m) => m.characterId === B)).toBe(true);
  });

  it("always includes critical memories, even past the limit", () => {
    const ms = [...Array.from({ length: 10 }, () => mem({ importance: 8 })), mem({ content: "critical", importance: 10, turn: 0 })];
    const out = rankMemories(ms, { turn: 30, presentIds: [], input: "" }, { total: 2, perCharacter: 2 });
    expect(out.map((m) => m.content)).toContain("critical");
  });
});

describe("memory retrieval", () => {
  it("stems so word forms match", () => {
    for (const [a, b] of [["promised", "promise"], ["promises", "promise"], ["letters", "letter"], ["apologized", "apologise"], ["stopped", "stop"], ["kisses", "kiss"], ["studies", "study"], ["invitation", "invite"]]) {
      expect(stem(a), `${a} ~ ${b}`).toBe(stem(b));
    }
    expect(stem("さくら")).toBe("さくら");
  });

  it("finds a memory by a different word form", () => {
    const promise = mem({ characterId: null, content: "Hikari made a promise on the roof", keywords: ["promise", "roof"], importance: 3, turn: 1 });
    const filler = Array.from({ length: 20 }, (_, i) => mem({ characterId: null, content: `chat ${i}`, importance: 3, turn: 18 }));
    const picked = rankMemories([promise, ...filler], { turn: 20, presentIds: [], input: "You promised me!" }, { total: 3, perCharacter: 3 });
    expect(picked[0]).toBe(promise);
  });

  it("falls back to the local retriever when another one fails", async () => {
    const broken: MemoryRetriever = { name: "broken", retrieve: async () => { throw new Error("down"); } };
    const ms = [mem({ content: "a" })];
    const q = { turn: 2, presentIds: [A], input: "" };
    expect(await retrieveMemories(ms, q, broken)).toEqual(await localRetriever.retrieve(ms, q));
  });
});

describe("validateTurn", () => {
  const state = baseState();
  const catalog = catalogFor(state);

  it("maps refs and names, drops protagonist lines and unknown speakers", () => {
    const { delta, warnings } = validateTurn(
      output({
        beats: [
          { kind: "dialogue", speaker: "C1", text: "Hello.", expression: "Happy Smile" },
          { kind: "dialogue", speaker: "Aoi", text: "I write the player.", expression: null },
          { kind: "dialogue", speaker: "Ghost", text: "Boo.", expression: null },
          { kind: "dialogue", speaker: "ren", text: "Hey.", expression: null },
        ],
      }),
      { state, catalog, playerInput: null },
    );
    expect(delta.turn).toBe(3);
    expect(delta.beats.map((b) => [b.kind, b.speakerId])).toEqual([
      ["system", B], // Ren wasn't here: an arrival line comes first
      ["dialogue", A],
      ["narration", null],
      ["dialogue", B],
    ]);
    expect(delta.beats[0].content).toBe("Ren arrives.");
    expect(delta.beats[1].expression).toBe("happy_smile");
    expect(warnings.join(" ")).toMatch(/protagonist/);
    // Ren spoke, so Ren is now present.
    expect(delta.presence.find((p) => p.characterId === B)?.isPresent).toBe(true);
  });

  it("characters come and go with reasons, and keep their own goals", () => {
    const { delta } = validateTurn(
      output({
        beats: [{ kind: "dialogue", speaker: "C1", text: "I have to go.", expression: null }],
        state: {
          entering: [{ character: "Ren", reason: "  looking for Hikari " }],
          leaving: [{ character: "C1", reason: "student council meeting" }, { character: "Ghost", reason: "x" }],
          agendas: [
            { character: "C1", goal: "finish the budget", whereabouts: "council room" },
            { character: "C2", goal: "", whereabouts: "" },
          ],
        },
      }),
      { state, catalog, playerInput: null },
    );
    expect(delta.movements).toEqual([
      { characterId: A, entered: false, reason: "student council meeting" },
      { characterId: B, entered: true, reason: "looking for Hikari" },
    ]);
    expect(delta.beats.map((b) => b.content)).toEqual(["Ren arrives: looking for Hikari", "I have to go.", "Hikari leaves: student council meeting"]);
    // She spoke this turn but left at the end: absent, and off the stage.
    expect(delta.presence.find((p) => p.characterId === A)?.isPresent).toBe(false);
    expect(delta.stage.characters.some((c) => c.character === A)).toBe(false);
    expect(delta.agendas).toEqual([{ characterId: A, goal: "finish the budget", whereabouts: "council room" }]);
    let n = 0;
    const next = applyDeltaToState(state, delta, () => `x${n++}`, "2026-01-01T00:00:00Z");
    expect(next.characters.find((c) => c.characterId === A)).toMatchObject({ isPresent: false, goal: "finish the budget", whereabouts: "council room" });
  });

  it("clamps relationship steps and ignores unknown characters", () => {
    const { delta } = validateTurn(
      output({
        state: {
          relationshipChanges: [
            { character: "C1", dimension: "trust", amount: 90, reason: "huge" },
            { character: "C1", dimension: "trust", amount: 10, reason: "more" },
            { character: "Nobody", dimension: "trust", amount: 5, reason: "?" },
          ],
        },
      }),
      { state, catalog, playerInput: null },
    );
    const total = delta.relationshipChanges.filter((r) => r.characterId === A && r.dimension === "trust").reduce((s, r) => s + r.amount, 0);
    expect(total).toBeLessThanOrEqual(MAX_RELATIONSHIP_STEP);
    expect(delta.relationshipChanges.every((r) => r.characterId === A)).toBe(true);
  });

  it("pads choices to two and only fires consequences that are due", () => {
    const { delta } = validateTurn(output({ choices: [{ text: "Only one" }], state: { firedConsequences: ["Q1", "Q9"] } }), { state, catalog, playerInput: null });
    expect(delta.choices.length).toBeGreaterThanOrEqual(2);
    expect(delta.firedConsequenceIds).toEqual(["q1"]);
  });

  it("schedules consequences relative to the current turn", () => {
    const { delta } = validateTurn(output({ state: { scheduleConsequences: [{ description: "Later", triggerCondition: "", afterTurns: 2 }] } }), {
      state,
      catalog,
      playerInput: null,
    });
    expect(delta.newConsequences[0].earliestTurn).toBe(5);
  });

  it("rejects an unknown location and keeps the current one", () => {
    const { delta } = validateTurn(output({ visual: { location: "L9", background: null, characters: [], illustration: null } }), { state, catalog, playerInput: null });
    expect(delta.locationId).toBe(L);
  });
});

describe("relationships between characters", () => {
  it("validates pairs, clamps, and applies with the scenario label", () => {
    const state = baseState();
    state.snapshot.npcRelationships = [{ fromCharacterId: B, toCharacterId: A, label: "old friends", description: "" }];
    const { delta, warnings } = validateTurn(
      output({
        state: {
          npcRelationshipChanges: [
            { from: "C2", to: "Hikari", dimension: "jealousy", amount: 40, reason: "saw them" },
            { from: "C1", to: "C1", dimension: "trust", amount: 5, reason: "self" },
            { from: "Ghost", to: "C1", dimension: "trust", amount: 5, reason: "?" },
          ],
        },
      }),
      { state, catalog: catalogFor(state), playerInput: null },
    );
    expect(delta.npcRelationshipChanges).toEqual([{ fromId: B, toId: A, dimension: "jealousy", amount: MAX_RELATIONSHIP_STEP, reason: "saw them" }]);
    expect(warnings.filter((w) => w.includes("between"))).toHaveLength(2);
    const next = applyDeltaToState(state, delta, () => "x", "2026-01-01T00:00:00Z");
    expect(next.npcRelationships[0]).toMatchObject({ fromId: B, toId: A, label: "old friends", jealousy: 15, trust: 0 });
  });
});

describe("who knows what", () => {
  it("maps event refs, never downgrades a witness, and rewinds with the story", () => {
    const state = baseState();
    state.events = [{ id: "e1", title: "Fight", description: "They argued.", importance: "major", turn: 2, witnessIds: [A], knowledge: [{ characterId: A, how: "witnessed", believedVersion: null, turn: 2 }] }];
    const { delta } = validateTurn(
      output({
        state: {
          knowledge: [
            { event: "E1", character: "Ren", how: "rumor", believedVersion: "Aoi started it" },
            { event: "E1", character: "C1", how: "told", believedVersion: null },
            { event: "E7", character: "C2", how: "told", believedVersion: null },
            { event: "new", character: "C2", how: "told", believedVersion: null },
          ],
        },
      }),
      { state, catalog: catalogFor(state), playerInput: null },
    );
    // E7 doesn't exist, "new" without a new event, and C1 already witnessed it
    expect(delta.knowledgeUpdates).toEqual([{ eventId: "e1", characterId: B, how: "rumor", believedVersion: "Aoi started it" }]);
    const snap = takeSnapshot(state);
    const next = applyDeltaToState(state, delta, () => "x", "2026-01-01T00:00:00Z");
    expect(next.events[0].knowledge.find((k) => k.characterId === B)).toMatchObject({ how: "rumor", believedVersion: "Aoi started it", turn: 3 });
    // branching back to turn 2 forgets the rumour
    expect(rewindTo(next, snap).events[0].knowledge.map((k) => k.characterId)).toEqual([A]);
  });

  it("finds characters mentioned by name", () => {
    const cast = [
      { characterId: A, name: "Hikari Tsukishiro" },
      { characterId: B, name: "Ren" },
    ];
    expect(mentionedIn("Have you seen tsukishiro-san?", cast)).toEqual([A]);
    expect(mentionedIn("I'll tell REN.", cast)).toEqual([B]);
    expect(mentionedIn("The rent is due", cast)).toEqual([]);
  });
});

describe("chapters", () => {
  it("ignores a chapter end that comes too early, accepts it later", () => {
    const early = baseState(); // turn 3 would be the chapter's 3rd turn
    expect(validateTurn(output({ state: { chapterEnd: { title: "Too soon", summary: "" } } }), { state: early, catalog: catalogFor(early), playerInput: null }).delta.chapterEnd).toBeNull();
    const later = baseState();
    later.session.turn = 5;
    const { delta } = validateTurn(output({ state: { chapterEnd: { title: "  First impressions  ", summary: "They met." } } }), { state: later, catalog: catalogFor(later), playerInput: null });
    expect(delta.chapterEnd).toEqual({ title: "First impressions", summary: "They met." });
    let n = 0;
    const next = applyDeltaToState(later, delta, () => `c${n++}`, "2026-01-01T00:00:00Z");
    expect(next.chapters).toEqual([
      { index: 1, title: "First impressions", summary: "They met.", status: "completed", startedTurn: 1 },
      { index: 2, title: "", summary: "", status: "active", startedTurn: 7 },
    ]);
    expect(next.memories.find((m) => m.type === "milestone")).toMatchObject({ importance: 8, content: expect.stringContaining('Chapter 1, "First impressions"') });
  });
});

describe("endings", () => {
  const end = { title: "  Hikari: Together ", kind: "happy" as const, epilogue: "Years later." };
  it("ignores an ending that comes too early or has an unknown kind", () => {
    const st = baseState();
    expect(validateTurn(output({ state: { ending: end } }), { state: st, catalog: catalogFor(st), playerInput: null }).delta.ending).toBeNull();
    st.session.turn = 9;
    const bad = { ...end, kind: "weird" } as unknown as typeof end;
    expect(validateTurn(output({ state: { ending: bad } }), { state: st, catalog: catalogFor(st), playerInput: null }).delta.ending).toBeNull();
  });
  it("ends the story: no more choices, chapter closed, remembered; a chapter end is dropped", () => {
    const st = baseState();
    st.session.turn = 9;
    const { delta } = validateTurn(output({ state: { ending: end, chapterEnd: { title: "x", summary: "" } } }), { state: st, catalog: catalogFor(st), playerInput: null });
    expect(delta.ending).toEqual({ title: "Hikari: Together", kind: "happy", epilogue: "Years later." });
    expect(delta.chapterEnd).toBeNull();
    let n = 0;
    const next = applyDeltaToState(st, delta, () => `e${n++}`, "2026-01-01T00:00:00Z");
    expect(next.session).toMatchObject({ status: "completed", pendingChoices: [], ending: { kind: "happy", turn: 10 } });
    expect(next.chapters.at(-1)?.status).toBe("completed");
    expect(next.memories.find((m) => m.importance === 10)?.content).toContain('The story ended: "Hikari: Together"');
    // a snapshot taken after the end rewinds to an open story at an earlier turn
    const before = takeSnapshot(st);
    const rewound = rewindTo(next, before);
    expect(rewound.session.status).toBe("active");
    expect(rewound.session.ending ?? null).toBeNull();
  });
});

describe("applyDeltaToState", () => {
  it("records the player's decision as a memory and fires consequences", () => {
    const state = baseState();
    const { delta } = validateTurn(
      output({
        state: {
          relationshipChanges: [{ character: "C1", dimension: "affection", amount: 5, reason: "kind" }],
          firedConsequences: ["Q1"],
          flags: [{ key: "helped_hikari", value: "true" }],
        },
      }),
      { state, catalog: catalogFor(state), playerInput: { text: "Help Hikari carry the boxes", wasFreeText: false, offeredChoices: ["a", "b"] } },
    );
    let n = 0;
    const next = applyDeltaToState(state, delta, () => `id${n++}`, "2026-01-01T00:00:00Z");
    expect(next.session.turn).toBe(3);
    expect(next.messages[0]).toMatchObject({ kind: "player", content: "Help Hikari carry the boxes" });
    expect(next.memories.find((m) => m.type === "decision")?.content).toMatch(/chose: Help Hikari/);
    expect(next.relationships.find((r) => r.characterId === A)?.affection).toBe(5);
    expect(next.consequences[0].status).toBe("fired");
    expect(next.flags.helped_hikari).toBe("true");
    // input state untouched
    expect(state.session.turn).toBe(2);
  });
});

describe("memory consolidation", () => {
  const old = (i: number, p: Partial<StoryMemory> = {}) => mem({ id: `m${i}`, content: `moment ${i}`, importance: 2, turn: i, ...p });
  it("only merges old, minor, first-hand, everyday memories of one character, once there are enough", () => {
    const ms = Array.from({ length: CONSOLIDATION.minCount }, (_, i) => old(i + 1));
    const turn = CONSOLIDATION.minCount + CONSOLIDATION.minAge;
    expect(pickConsolidation(ms, turn)?.memories).toHaveLength(CONSOLIDATION.minCount);
    // one is too recent → not enough
    expect(pickConsolidation(ms, turn - 1)).toBeNull();
    // promises, hearsay, important memories and story-level memories never count
    const mixed = [...ms.slice(0, -1), old(90, { type: "promise", turn: 1 })];
    expect(pickConsolidation(mixed, turn)).toBeNull();
    expect(pickConsolidation([...ms.slice(0, -1), old(91, { epistemic: "told", turn: 1 })], turn)).toBeNull();
    expect(pickConsolidation([...ms.slice(0, -1), old(92, { importance: 6, turn: 1 })], turn)).toBeNull();
    expect(pickConsolidation(ms.map((m) => ({ ...m, characterId: null })), turn)).toBeNull();
  });

  it("is saved with the turn, hides the originals, and branching from before brings them back", () => {
    const st = baseState();
    st.session.turn = 30;
    st.memories = Array.from({ length: 10 }, (_, i) => old(i + 1));
    const pick = pickConsolidation(st.memories, 31)!;
    const c = validConsolidation(toConsolidation(pick, fallbackSummary("Hikari", pick.memories), ["gate"]), st)!;
    expect(c.content).toMatch(/^Hikari remembers, from turns 1–10: moment 1; moment 2/);
    expect(c.importance).toBe(3);
    expect(c.keywords).toContain("gate");
    const snap = takeSnapshot(st);
    const { delta } = validateTurn(output({}), { state: st, catalog: catalogFor(st), playerInput: null });
    delta.consolidation = c;
    let n = 0;
    const next = applyDeltaToState(st, delta, () => `n${n++}`, "2026-01-01T00:00:00Z");
    expect(next.memories.filter((m) => m.supersededAtTurn === 31)).toHaveLength(10);
    expect(next.memories.find((m) => m.content === c.content)).toMatchObject({ characterId: A, turn: 31, importance: 3 });
    // a second merge of the same (now inactive) memories is rejected
    expect(validConsolidation(c, next)).toBeNull();
    // rewinding to turn 30 drops the summary and reactivates the originals
    const back = rewindTo(next, snap);
    expect(back.memories.some((m) => m.content === c.content)).toBe(false);
    expect(back.memories.filter((m) => m.supersededAtTurn !== undefined)).toHaveLength(0);
  });
});

describe("buildRecap", () => {
  it("has nothing to recap before turn 2", () => {
    const st = baseState();
    st.session.turn = 1;
    expect(buildRecap(toPlayView(st))).toBeNull();
  });
  it("recaps closed chapters, key events, bonds and the last exchange, without AI", () => {
    const st = baseState();
    st.session.turn = 7;
    st.session.runningSummary = "Aoi and Hikari keep clashing.";
    st.chapters = [
      { index: 1, title: "First impressions", summary: "They met.", status: "completed", startedTurn: 1 },
      { index: 2, title: "", summary: "", status: "active", startedTurn: 6 },
    ];
    const ev = (title: string, importance: StoryState["events"][number]["importance"], turn: number) => ({ id: title, title, description: "", importance, turn, witnessIds: [], knowledge: [] });
    st.events = [ev("Tiny", "minor", 6), ev("Rooftop", "major", 2), ev("Gate", "moderate", 1), ev("Letter", "critical", 5), ev("Rain", "moderate", 3), ev("Bell", "moderate", 4)];
    st.relationships[0].trust = -30;
    st.messages = [
      { seq: 1, turn: 6, kind: "player", speakerId: null, speakerName: null, content: "Apologise", expression: null },
      { seq: 2, turn: 7, kind: "dialogue", speakerId: A, speakerName: "Hikari", content: "Hmph.", expression: null },
      { seq: 3, turn: 7, kind: "thought", speakerId: null, speakerName: null, content: "(thinking)", expression: null },
    ];
    const r = buildRecap(toPlayView(st))!;
    expect(r.chapters).toEqual([{ index: 1, title: "First impressions", summary: "They met." }]);
    expect(r.summary).toBe("Aoi and Hikari keep clashing.");
    // top 4 by importance, then recency (Gate is the oldest moderate; Tiny is minor), shown in story order
    expect(r.keyEvents.map((e) => e.title)).toEqual(["Rooftop", "Rain", "Bell", "Letter"]);
    expect(r.bonds).toEqual([
      { name: "Hikari", feeling: expect.any(String), label: "Rivals" },
      { name: "Ren", feeling: expect.any(String), label: "Friends" },
    ]);
    expect(r.lastAction).toBe("Apologise");
    expect(r.lastLine).toEqual({ speaker: "Hikari", text: "Hmph." });
    expect(r.location).toBe("Rooftop");
  });
});

describe("toPlayView", () => {
  it("never sends secrets, sheets or consequence text to the client", () => {
    const view = toPlayView(baseState());
    const json = JSON.stringify(view);
    expect(json).not.toContain("secrets");
    expect(json).not.toContain("Ren hears about it");
    expect(view.pendingThreads).toBe(1);
  });
});

describe("story engine with the demo storyteller", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-story-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const U = "dddddddd-0000-4000-8000-000000000004";
  const repo = new DemoRepository(U, "Aoi", dir);
  const ctx = { user: { id: U, email: null, isDemo: true }, repo };
  let engine: typeof import("@/lib/story/engine");
  let storyId = "";

  beforeAll(async () => {
    engine = await import("@/lib/story/engine");
    const hikari = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari", personality: { secrets: ["Writes letters to herself"] } }));
    const scenarioId = await repo.saveScenario(
      null,
      scenarioInputSchema.parse({
        title: "Seiran",
        premise: "A transfer student meets the council president.",
        openingSituation: "First morning at Seiran.",
        status: "ready",
        protagonist: { mode: "self", name: "Aoi" },
        cast: [{ characterId: hikari, relationshipToProtagonist: "rivals" }],
      }),
    );
    storyId = await engine.startStory(ctx, scenarioId);
  });

  it("starts with an opening turn saved to the store", async () => {
    const s = (await repo.getStory(storyId))!;
    expect(s.session.turn).toBe(1);
    expect(s.messages.some((m) => m.speakerName === "Hikari")).toBe(true);
    expect(s.flags.met_hikari).toBe("true");
    expect(s.messages[0].content).toContain("First morning at Seiran.");
    expect(s.session.pendingChoices).toHaveLength(3);
    expect(s.relationships[0].label).toBe("Rivals");
  });

  it("choices change relationships, are remembered, and come back later", async () => {
    // Turn 2: a cold choice.
    let s = (await repo.getStory(storyId))!;
    const ignore = s.session.pendingChoices.findIndex((c) => c.startsWith("Ignore"));
    await engine.playTurn(ctx, storyId, { type: "choice", index: ignore, expectedTurn: 1 });
    s = (await repo.getStory(storyId))!;
    const rel = s.relationships[0];
    expect(rel.trust).toBeLessThan(0);
    expect(s.memories.some((m) => m.type === "argument" && m.characterId)).toBe(true);
    expect(s.consequences.filter((c) => c.status === "pending")).toHaveLength(1);

    // Turn 3: free text. Hikari brings up the earlier slight.
    const r = await engine.playTurn(ctx, storyId, { type: "free", text: "Sorry about earlier. Thank you for waiting.", expectedTurn: 2 });
    expect(r.usedMemoryIds.length).toBeGreaterThan(0);
    s = (await repo.getStory(storyId))!;
    const turn3 = s.messages.filter((m) => m.turn === 3);
    expect(turn3.some((m) => m.content.startsWith("I haven't forgotten"))).toBe(true);
    expect(s.relationships[0].affection).toBeGreaterThan(rel.affection);

    // Turn 4: the scheduled consequence is due and fires.
    await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 3 });
    s = (await repo.getStory(storyId))!;
    expect(s.messages.filter((m) => m.turn === 4).some((m) => /catches up with you/.test(m.content))).toBe(true);
    expect(s.consequences.filter((c) => c.status === "pending")).toHaveLength(0);

    // Turn 5: the demo storyteller closes chapter 1; it's remembered.
    await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 4 });
    s = (await repo.getStory(storyId))!;
    expect(s.chapters.map((c) => [c.index, c.status])).toEqual([[1, "completed"], [2, "active"]]);
    expect(s.memories.some((m) => m.type === "milestone" && m.content.startsWith("Chapter 1"))).toBe(true);
    expect((await repo.listSessions())[0].chapterIndex).toBe(2);
  });

  it("rejects a stale turn instead of overwriting", async () => {
    await expect(engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 1 })).rejects.toBeInstanceOf(StoryConflictError);
  });

  it("branches: the copy moves on, the original stays", async () => {
    const original = (await repo.getStory(storyId))!;
    const branchId = await repo.branchStory(storyId, "Seiran (branch)");
    const branch = (await repo.getStory(branchId))!;
    expect(branch.session).toMatchObject({ turn: original.session.turn, parentId: storyId, title: "Seiran (branch)" });
    expect(branch.memories.map((m) => m.content)).toEqual(original.memories.map((m) => m.content));
    expect(branch.memories[0].id).not.toBe(original.memories[0].id);
    await engine.playTurn(ctx, branchId, { type: "choice", index: 0, expectedTurn: branch.session.turn });
    expect((await repo.getStory(branchId))!.session.turn).toBe(original.session.turn + 1);
    expect((await repo.getStory(storyId))!.session.turn).toBe(original.session.turn);
    await repo.deleteStory(branchId);
  });

  it("branches from an earlier turn: the story as it was then", async () => {
    const original = (await repo.getStory(storyId))!;
    const id2 = await repo.branchStory(storyId, "Seiran (turn 2)", 2);
    const b = (await repo.getStory(id2))!;
    expect(b.session.turn).toBe(2);
    expect(Math.max(...b.messages.map((m) => m.turn))).toBe(2);
    expect(b.chapters).toEqual([expect.objectContaining({ index: 1, status: "active" })]);
    expect(b.consequences).toHaveLength(1); // scheduled at turn 2, not yet fired
    expect(b.memories.every((m) => m.turn <= 2)).toBe(true);
    expect(b.relationships[0].trust).toBeLessThan(0);
    // plays on independently
    await engine.playTurn(ctx, id2, { type: "choice", index: 0, expectedTurn: 2 });
    expect((await repo.getStory(id2))!.session.turn).toBe(3);
    expect((await repo.getStory(storyId))!.session.turn).toBe(original.session.turn);
    await expect(repo.branchStory(storyId, "x", 99)).rejects.toThrow(/can't be branched/);
    await repo.deleteStory(id2);
  });

  it("with two characters: both on stage, and they react to each other", async () => {
    const a = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Mio" }));
    const b = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Ren" }));
    const sc = await repo.saveScenario(
      null,
      scenarioInputSchema.parse({
        title: "Duo",
        premise: "Two friends.",
        status: "ready",
        protagonist: { mode: "self", name: "Aoi" },
        cast: [{ characterId: a }, { characterId: b }],
      }),
    );
    const id = await engine.startStory(ctx, sc);
    await engine.playTurn(ctx, id, { type: "free", text: "Thank you both for helping me.", expectedTurn: 1 });
    const s = (await repo.getStory(id))!;
    expect(s.session.stage?.characters).toHaveLength(2);
    expect(s.npcRelationships).toEqual([expect.objectContaining({ fromId: a, toId: b, jealousy: 4 })]);
    await repo.deleteStory(id);
  });

  it("save slots: name the current point, load it as a branch, delete it", async () => {
    const before = (await repo.getStory(storyId))!;
    const saveId = await repo.saveStoryPoint(storyId, "  ");
    await repo.saveStoryPoint(storyId, "Chapter two");
    let s = (await repo.getStory(storyId))!;
    expect(s.saves?.map((x) => [x.name, x.turn])).toEqual([["Chapter two", before.session.turn], [`Turn ${before.session.turn}`, before.session.turn]]);
    expect(s.saves?.[0].preview).not.toBe("");
    // a branch doesn't take the saves with it
    const b = await repo.branchStory(storyId, "copy", before.session.turn);
    expect((await repo.getStory(b))!.saves).toEqual([]);
    await repo.deleteStory(b);
    await repo.deleteStorySave(storyId, saveId);
    s = (await repo.getStory(storyId))!;
    expect(s.saves?.map((x) => x.name)).toEqual(["Chapter two"]);
    await expect(repo.deleteStorySave(storyId, saveId)).rejects.toThrow();
  });

  it("reaches an ending, refuses more turns, and can be reopened from an earlier turn", async () => {
    await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 5 });
    await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 6 });
    await engine.playTurn(ctx, storyId, { type: "free", text: "Goodbye, Hikari.", expectedTurn: 7 });
    const s = (await repo.getStory(storyId))!;
    expect(s.session.status).toBe("completed");
    expect(s.session.ending).toMatchObject({ turn: 8, title: expect.stringContaining("Hikari") });
    expect(s.session.pendingChoices).toEqual([]);
    expect(s.messages.some((m) => m.content === "And so, this story comes to its end.")).toBe(true);
    await expect(engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 8 })).rejects.toThrow(/ended/);
    await expect(repo.saveStoryPoint(storyId, "after")).rejects.toThrow(/ended/);
    const [summary] = await repo.listSessions();
    expect(summary.ending).toEqual({ title: s.session.ending!.title, kind: s.session.ending!.kind });
    const again = await repo.branchStory(storyId, "Seiran (turn 7)", 7);
    const b = (await repo.getStory(again))!;
    expect(b.session.status).toBe("active");
    expect(b.session.ending ?? null).toBeNull();
    expect(b.session.pendingChoices.length).toBeGreaterThan(0);
    await repo.deleteStory(again);
  });

  it("merges a character's old minor memories during a turn (demo storyteller)", async () => {
    const sc = (await repo.listSessions()).find((x) => x.id === storyId)!.scenarioId!;
    const id = await engine.startStory(ctx, sc);
    const hikari = (await repo.getStory(id))!.snapshot.cast[0].characterId;
    await repo.mutate((d) => {
      const st = d.stories.find((x) => x.session.id === id)!;
      st.session.turn = 20;
      for (let i = 0; i < 9; i++) st.memories.push(mem({ id: crypto.randomUUID(), characterId: hikari, content: `tea break ${i}`, importance: 2, turn: 1 }));
    });
    await engine.playTurn(ctx, id, { type: "continue", expectedTurn: 20 });
    const s = (await repo.getStory(id))!;
    expect(s.memories.filter((m) => m.content.startsWith("tea break"))).toHaveLength(0);
    const summary = s.memories.find((m) => m.content.includes("[Demo] Hikari remembers 9 small moments"));
    expect(summary).toMatchObject({ characterId: hikari, turn: 21 });
    await repo.deleteStory(id);
  });

  it("lists the story and deletes it", async () => {
    const list = await repo.listSessions();
    expect(list[0]).toMatchObject({ id: storyId, title: "Seiran" });
    await repo.deleteStory(storyId);
    expect(await repo.getStory(storyId)).toBeNull();
  });
});
