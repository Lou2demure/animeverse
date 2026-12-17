import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { characterInputSchema, scenarioInputSchema } from "@/lib/data/schemas";
import { AIOrchestrator } from "@/lib/ai/orchestrator";
import { parseRecording, playDurationSeconds, RecordingUnreadableError, stageForLine, type StoredRecording } from "@/lib/replay/format";
import { buildPlaylist, findPosition, lineFor, nextSceneIndex } from "@/lib/replay/playlist";

process.env.AI_PROVIDER = "mock";
process.env.DEMO_MODE = "true";

/**
 * Generate once, replay forever: an AI playthrough is recorded scene by scene
 * and replayed without a single AI call.
 */
describe("playthrough recordings and Replay Mode", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-replay-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const U = "eeeeeeee-0000-4000-8000-000000000005";
  const repo = new DemoRepository(U, "Aoi", dir);
  const ctx = { user: { id: U, email: null, isDemo: true }, repo };
  let engine: typeof import("@/lib/story/engine");
  let ai: typeof import("@/lib/ai");
  let scenarioId = "";
  let storyId = "";

  const aiCalls = async () => (await ai.usageStore().summary(U, new Date(0))).reduce((n, r) => n + r.calls, 0);

  beforeAll(async () => {
    engine = await import("@/lib/story/engine");
    ai = await import("@/lib/ai");
    const hikari = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari" }));
    scenarioId = await repo.saveScenario(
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

  it("records every turn as it is played, before the story ends", async () => {
    await engine.playTurn(ctx, storyId, { type: "choice", index: 0, expectedTurn: 1 });
    await engine.playTurn(ctx, storyId, { type: "free", text: "I'll walk you to class.", expectedTurn: 2 });
    const live = await repo.findLiveRecording(storyId);
    expect(live).toMatchObject({ status: "recording", turns: [1, 2, 3] });
    const stored = (await repo.getRecording(live!.id))!;
    const { recording, problems } = parseRecording(stored);
    expect(problems).toEqual([]);
    const story = (await repo.getStory(storyId, { messageLimit: 1000 }))!;
    // Every line, in order, exactly as saved in the story.
    expect(recording.frames.flatMap((f) => f.lines.map((l) => l.content))).toEqual(story.messages.map((m) => m.content));
    // The player's decision is kept as what happened, not as a choice.
    expect(recording.frames[1].player).toMatchObject({ wasFreeText: false });
    expect(recording.frames[1].player!.offeredChoices.length).toBeGreaterThan(1);
    expect(recording.frames[2].player).toMatchObject({ text: "I'll walk you to class.", wasFreeText: true });
    expect(recording.frames[0].stage.characters.map((c) => c.name)).toContain("Hikari");
    // Not in the library until it ends or is converted.
    expect((await repo.listRecordings()).filter((r) => r.status === "completed")).toEqual([]);
  });

  let snapshotId = "";
  it("Convert current playthrough to script: a separate, finished copy; the story carries on", async () => {
    const { snapshotPlaythrough } = await import("@/lib/replay/recorder");
    const before = await aiCalls();
    const res = await snapshotPlaythrough(repo, storyId);
    expect(res.created).toBe(true);
    snapshotId = res.id;
    expect(await aiCalls()).toBe(before);
    await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: 3 });
    const snap = parseRecording((await repo.getRecording(snapshotId))!).recording;
    expect(snap).toMatchObject({ kind: "snapshot", status: "completed", turnCount: 3, ending: null });
    expect(snap.frames.map((f) => f.turn)).toEqual([1, 2, 3]);
    expect((await repo.findLiveRecording(storyId))!.turns).toEqual([1, 2, 3, 4]);
  });

  let liveId = "";
  it("finalizes the recording when the story reaches an ending", async () => {
    for (let t = 4; t < 7; t++) await engine.playTurn(ctx, storyId, { type: "continue", expectedTurn: t });
    await engine.playTurn(ctx, storyId, { type: "free", text: "Goodbye, Hikari.", expectedTurn: 7 });
    const story = (await repo.getStory(storyId))!;
    expect(story.session.status).toBe("completed");
    liveId = (await repo.findLiveRecording(storyId))!.id;
    const { recording, problems } = parseRecording((await repo.getRecording(liveId))!);
    expect(problems).toEqual([]);
    expect(recording).toMatchObject({ status: "completed", turnCount: 8, ending: { turn: 8, kind: story.session.ending!.kind } });
    expect(recording.frames.at(-1)!.ending?.title).toBe(story.session.ending!.title);
    expect(recording.frames.some((f) => f.changes.chapterEnd)).toBe(true);
    expect(recording.completedAt).toBeTruthy();
    expect(recording.header).toMatchObject({ scenarioTitle: "Seiran", protagonistName: "Aoi", cast: [expect.objectContaining({ name: "Hikari" })] });
    const listed = (await repo.listRecordings()).filter((r) => r.status === "completed").map((r) => r.id);
    expect(listed.sort()).toEqual([liveId, snapshotId].sort());
  });

  it("replays 1,000 times with zero AI requests, from saved data only", async () => {
    const { loadReplay } = await import("@/lib/replay/load");
    const run = vi.spyOn(AIOrchestrator.prototype, "run");
    const before = await aiCalls();
    expect(before).toBeGreaterThan(0); // the AI playthrough itself did use the (mock) AI
    for (let i = 0; i < 1000; i++) {
      const loaded = await loadReplay(repo, liveId);
      if (!loaded?.ok) throw new Error("replay failed to load");
      const items = buildPlaylist(loaded.recording.frames);
      // Read every line to the end, as the replay screen does.
      for (let k = 0; k < items.length; k++) {
        const shown = lineFor(items, loaded.recording.frames, k)!;
        stageForLine(shown.frame, shown.line);
      }
      if (i % 100 === 0) await repo.saveReplayPosition(liveId, { turn: 8, line: 0, finished: true, speed: 1, auto: false, scene: null, savedAt: "" });
    }
    expect(run).not.toHaveBeenCalled();
    expect(await aiCalls()).toBe(before);
    run.mockRestore();
  });

  it("saves and restores the replay position", async () => {
    const { recording } = parseRecording((await repo.getRecording(liveId))!);
    const items = buildPlaylist(recording.frames);
    const i = items.findIndex((it) => it.type === "line" && recording.frames[it.f].turn === 4);
    const it4 = items[i] as { f: number; l: number };
    await repo.saveReplayPosition(liveId, { turn: 4, line: it4.l, finished: false, speed: 2, auto: false, scene: null, savedAt: "" });
    const again = parseRecording((await repo.getRecording(liveId))!).recording;
    expect(again.position).toMatchObject({ turn: 4, speed: 2 });
    expect(findPosition(items, again.frames, again.position!)).toBe(i);
    expect(nextSceneIndex(items, i)).toBeGreaterThan(i);
    expect(findPosition(items, again.frames, { turn: 4, line: 0, finished: true })).toBe(items.length - 1);
  });

  it("keeps every playthrough of a scenario separately, and survives edits and deletes of the source", async () => {
    const second = await engine.startStory(ctx, scenarioId);
    await engine.playTurn(ctx, second, { type: "continue", expectedTurn: 1 });
    const secondLive = (await repo.findLiveRecording(second))!;
    expect(secondLive.id).not.toBe(liveId);
    const original = JSON.stringify((await repo.getRecording(liveId))!.frames);
    // Edit the scenario and delete the original story: the recording doesn't change.
    const sc = (await repo.getScenario(scenarioId))!;
    await repo.saveScenario(scenarioId, scenarioInputSchema.parse({ ...sc, title: "Renamed", premise: "Something else entirely." }));
    await repo.deleteStory(storyId);
    const after = (await repo.getRecording(liveId))!;
    expect(JSON.stringify(after.frames)).toBe(original);
    expect(after.sessionId).toBeNull();
    expect(parseRecording(after).recording.header.scenarioTitle).toBe("Seiran");
  });

  it("records a branch on its own, with the scenes it inherited", async () => {
    const third = await engine.startStory(ctx, scenarioId);
    await engine.playTurn(ctx, third, { type: "continue", expectedTurn: 1 });
    await engine.playTurn(ctx, third, { type: "continue", expectedTurn: 2 });
    const branch = await repo.branchStory(third, "Seiran (branch, turn 2)", 2);
    await engine.playTurn(ctx, branch, { type: "continue", expectedTurn: 2 });
    const rec = (await repo.findLiveRecording(branch))!;
    expect(rec.turns).toEqual([1, 2, 3]);
    const mine = parseRecording((await repo.getRecording(rec.id))!).recording;
    const parent = parseRecording((await repo.getRecording((await repo.findLiveRecording(third))!.id))!).recording;
    expect(mine.frames[0].lines.map((l) => l.content)).toEqual(parent.frames[0].lines.map((l) => l.content));
  });

  it("fills in stories played before recording existed", async () => {
    const { syncLiveRecording } = await import("@/lib/replay/recorder");
    const old = await engine.startStory(ctx, scenarioId);
    await engine.playTurn(ctx, old, { type: "continue", expectedTurn: 1 });
    // Simulate an old story: throw its recording away.
    await repo.deleteRecording((await repo.findLiveRecording(old))!.id);
    const before = await aiCalls();
    const { id } = await syncLiveRecording(repo, old);
    expect(await aiCalls()).toBe(before);
    const { recording, problems } = parseRecording((await repo.getRecording(id))!);
    expect(problems).toEqual([]);
    expect(recording.frames.map((f) => f.turn)).toEqual([1, 2]);
    const story = (await repo.getStory(old, { messageLimit: 1000 }))!;
    expect(recording.frames.flatMap((f) => f.lines.map((l) => l.content))).toEqual(story.messages.map((m) => m.content));
  });
});

describe("recording format", () => {
  const frame = (turn: number) => ({
    turn,
    recordedAt: null,
    chapter: { index: 1, title: "" },
    player: null,
    stage: {
      locationId: null,
      locationName: null,
      background: { id: null, name: null, src: null, fallback: "gradient" },
      characters: [],
      illustration: null,
    },
    lines: [{ kind: "narration", speakerId: null, speakerName: null, content: `line ${turn}`, expression: null, sprite: null }],
  });
  const stored = (over: Partial<StoredRecording>): StoredRecording => ({
    id: "r",
    sessionId: null,
    scenarioId: null,
    kind: "live",
    status: "completed",
    formatVersion: 1,
    title: "T",
    header: { title: "T", scenarioId: null, scenarioTitle: "S", protagonistName: "Aoi", cast: [], theme: null, cover: null },
    ending: null,
    turnCount: 3,
    durationSeconds: null,
    position: null,
    startedAt: "",
    completedAt: null,
    frames: [1, 2, 3].map((t) => ({ turn: t, frame: frame(t) })),
    ...over,
  });

  it("reads a minimal v1 recording (older fields optional)", () => {
    const { recording, problems } = parseRecording(stored({}));
    expect(problems).toEqual([]);
    expect(recording.frames).toHaveLength(3);
    expect(recording.frames[0].changes.relationships).toEqual([]);
  });

  it("reports damaged and missing scenes instead of inventing them", () => {
    const { recording, problems } = parseRecording(stored({ turnCount: 4, frames: [{ turn: 1, frame: frame(1) }, { turn: 2, frame: { nope: true } }, { turn: 3, frame: frame(3) }] }));
    expect(recording.frames.map((f) => f.turn)).toEqual([1, 3]);
    expect(problems.join(" ")).toMatch(/Scene 2 is damaged/);
    expect(problems.join(" ")).toMatch(/Scenes 2, 4 are missing|Scenes 2 and 4|Scenes 2, 4/);
  });

  it("refuses recordings it can't read, with a reason", () => {
    expect(() => parseRecording(stored({ formatVersion: 99 }))).toThrow(RecordingUnreadableError);
    expect(() => parseRecording(stored({ frames: [] }))).toThrow(/no readable scenes/);
    expect(() => parseRecording(stored({ header: null }))).toThrow(/damaged/);
  });

  it("counts play time without long breaks", () => {
    expect(playDurationSeconds([null])).toBeNull();
    expect(playDurationSeconds(["2026-01-01T10:00:00Z", "2026-01-01T10:02:00Z", "2026-01-01T15:00:00Z"])).toBe(60 + 120 + 600);
  });
});

/**
 * Replay Mode must not be able to reach the AI. Walk every import from the
 * replay page and its client screen, and fail on anything that leads to an
 * AI client, the orchestrator or the story engine.
 */
describe("Replay Mode has no path to the AI", () => {
  const root = path.resolve(__dirname, "../..");
  const FORBIDDEN = [/src\/lib\/ai\/(?!types\.ts$)/, /src\/lib\/story\/(engine|narrate|actions|consolidate|batch-consolidate)\.ts$/, /@anthropic-ai\//, /src\/lib\/replay\/recorder\.ts$/];

  function resolveImport(from: string, spec: string): string | null {
    let base: string;
    if (spec.startsWith("@/")) base = path.join(root, "src", spec.slice(2));
    else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
    else return spec; // package
    for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      const p = base + ext;
      if (existsSync(p) && !p.endsWith("/")) {
        try {
          readFileSync(p);
          return p;
        } catch {
          /* directory */
        }
      }
    }
    return null;
  }

  function closure(entry: string): Set<string> {
    const seen = new Set<string>();
    const stack = [entry];
    while (stack.length) {
      const file = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      if (!file.startsWith(root)) continue;
      const src = readFileSync(file, "utf8");
      // Type-only imports are erased at build time, so they can't run anything.
      for (const m of src.matchAll(/(?:import|export)\s+(?!type\s)[^"';]*?from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g)) {
        const r = resolveImport(file, m[1] ?? m[2]);
        if (r) stack.push(r);
      }
    }
    return seen;
  }

  it.each(["src/app/replay/[id]/page.tsx", "src/components/replay/replay-screen.tsx", "src/lib/replay/actions.ts"])("%s", (entry) => {
    const files = [...closure(path.join(root, entry))].map((f) => (f.startsWith(root) ? path.relative(root, f) : f));
    expect(files.length).toBeGreaterThan(3);
    const bad = files.filter((f) => FORBIDDEN.some((re) => re.test(f)));
    expect(bad).toEqual([]);
  });
});
