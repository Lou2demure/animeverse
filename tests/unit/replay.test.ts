import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { scenarioInputSchema } from "@/lib/data/schemas";
import { AIOrchestrator } from "@/lib/ai/orchestrator";
import { parseRecording, playDurationSeconds, RecordingUnreadableError, stageForLine, type StoredRecording } from "@/lib/replay/format";
import { loadReplay } from "@/lib/replay/load";
import { buildPlaylist, findPosition, lineFor, nextSceneIndex } from "@/lib/replay/playlist";

const U = "1e6ac700-0000-4000-8000-000000000001";
const ENDED = "afc43922-df2c-413b-aa5b-b75f2b44cb30";
const RECORDING = "481271d0-5b83-426c-9544-7a40e51d7fea";

/**
 * Saved recordings of old AI playthroughs. The fixture was written by the
 * storyteller this app used to have; replaying must keep working without it.
 */
describe("saved recordings and Replay Mode", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-replay-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, "users"));
  copyFileSync(path.resolve(__dirname, "../fixtures/legacy-ai-stories.json"), path.join(dir, "users", `${U}.json`));
  const repo = new DemoRepository(U, "Aoi", dir);

  it("plays a finished recording from start to end, from saved data only", async () => {
    const run = vi.spyOn(AIOrchestrator.prototype, "run");
    const loaded = await loadReplay(repo, RECORDING);
    if (!loaded?.ok) throw new Error("replay failed to load");
    expect(loaded.recording).toMatchObject({ status: "completed", turnCount: 8, ending: { turn: 8 } });
    expect(loaded.recording.header).toMatchObject({ scenarioTitle: "Seiran", protagonistName: "Aoi" });
    const items = buildPlaylist(loaded.recording.frames);
    const read: string[] = [];
    for (let k = 0; k < items.length; k++) {
      const shown = lineFor(items, loaded.recording.frames, k)!;
      stageForLine(shown.frame, shown.line);
      if (items[k].type === "line") read.push(shown.line!.content);
    }
    const story = (await repo.getStory(ENDED, { messageLimit: 1000 }))!;
    for (const m of story.messages.filter((x) => x.kind !== "system")) expect(read).toContain(m.content);
    expect(run).not.toHaveBeenCalled();
    run.mockRestore();
  });

  it("saves and restores the replay position", async () => {
    const { recording } = parseRecording((await repo.getRecording(RECORDING))!);
    const items = buildPlaylist(recording.frames);
    const i = items.findIndex((it) => it.type === "line" && recording.frames[it.f].turn === 4);
    const it4 = items[i] as { f: number; l: number };
    await repo.saveReplayPosition(RECORDING, { turn: 4, line: it4.l, finished: false, speed: 2, auto: false, scene: null, savedAt: "" });
    const again = parseRecording((await repo.getRecording(RECORDING))!).recording;
    expect(again.position).toMatchObject({ turn: 4, speed: 2 });
    expect(findPosition(items, again.frames, again.position!)).toBe(i);
    expect(nextSceneIndex(items, i)).toBeGreaterThan(i);
    expect(findPosition(items, again.frames, { turn: 4, line: 0, finished: true })).toBe(items.length - 1);
  });

  it("survives edits to the scenario and deletion of the story it came from", async () => {
    const original = JSON.stringify((await repo.getRecording(RECORDING))!.frames);
    const [{ id }] = await repo.listScenarios();
    const sc = (await repo.getScenario(id))!;
    await repo.saveScenario(id, scenarioInputSchema.parse({ ...sc, title: "Renamed", premise: "Something else entirely." }));
    await repo.deleteStory(ENDED);
    const after = (await repo.getRecording(RECORDING))!;
    expect(JSON.stringify(after.frames)).toBe(original);
    expect(after.sessionId).toBeNull();
    expect(parseRecording(after).recording.header.scenarioTitle).toBe("Seiran");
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
