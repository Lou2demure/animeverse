import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { compileScript } from "@/lib/scripts/compile";
import { loadScriptAssets } from "@/lib/scripts/catalog";
import { parseScript, scriptInputSchema } from "@/lib/scripts/format";
import { scriptFromLegacyStory, splitText } from "@/lib/scripts/from-legacy-story";
import { loadLegacyStory } from "@/lib/story/legacy";
import { buildPlaylist, lineFor, nextSceneIndex } from "@/lib/story/legacy-playlist";

/** Stories the old AI storyteller wrote stay readable and are never changed. */
const U = "1e6ac700-0000-4000-8000-000000000001";
const fixture = path.resolve(__dirname, "../fixtures/legacy-ai-stories.json");
const STORIES = [
  ["finished, with a recording", "afc43922-df2c-413b-aa5b-b75f2b44cb30", 8],
  ["in progress, with a recording", "c3bacb03-63c9-4459-809a-72fa3149a7c0", 3],
  ["from before recordings existed", "eca0080c-d8bd-425c-a903-b8972e1e381b", 5],
] as const;

describe("old AI stories", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-legacy-"));
  const file = path.join(dir, "users", `${U}.json`);
  mkdirSync(path.join(dir, "users"));
  const repo = new DemoRepository(U, "Aoi", dir);
  beforeEach(() => copyFileSync(fixture, file));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("are all still listed", async () => {
    expect((await repo.listSessions()).map((s) => s.id).sort()).toEqual(STORIES.map((s) => s[1]).sort());
  });

  it.each(STORIES)("%s: every saved line is there, in order, and nothing is written", async (_name, id, turns) => {
    const before = readFileSync(file, "utf8");
    const { frames } = (await loadLegacyStory(repo, id))!;
    expect(frames.map((f) => f.turn)).toEqual(Array.from({ length: turns }, (_, i) => i + 1));
    const story = (await repo.getStory(id, { messageLimit: 1000 }))!;
    expect(frames.flatMap((f) => f.lines.map((l) => l.content))).toEqual(story.messages.map((m) => m.content));
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("read from the first line to the ending, without the recording", async () => {
    const id = STORIES[0][1];
    const withRecording = (await loadLegacyStory(repo, id))!;
    const doc = JSON.parse(readFileSync(file, "utf8"));
    expect(doc.recordings.length).toBeGreaterThan(0);
    delete doc.recordings;
    writeFileSync(file, JSON.stringify(doc));
    const story = (await loadLegacyStory(repo, id))!;
    expect(story).toEqual(withRecording);
    expect(story.ending).toMatchObject({ turn: 8 });
    const items = buildPlaylist(story.frames);
    const read = items.flatMap((it, i) => (it.type === "line" ? [lineFor(items, story.frames, i)!.line!.content] : []));
    expect(read).toEqual(story.frames.flatMap((f) => f.lines.filter((l) => l.kind !== "system").map((l) => l.content)));
    expect(items.at(-1)!.type).toBe("end");
    expect(nextSceneIndex(items, 0)).toBeGreaterThan(0);
  });

  it.each(STORIES)("%s: copies to a script that plays the same words", async (_name, id) => {
    const story = (await loadLegacyStory(repo, id))!;
    const characters = await repo.listCharacters();
    const scenario = (await repo.getScenario(story.scenarioId!))!;
    const input = scriptInputSchema.parse(
      scriptFromLegacyStory({
        title: story.title,
        header: story.header,
        frames: story.frames,
        known: { locations: new Set(scenario.locations.map((l) => l.id)), backgrounds: new Set(), illustrations: new Set(), images: new Set(), characters: new Set(characters.map((c) => c.id)) },
      }),
    );
    const scriptId = await repo.createScript(story.scenarioId, input);
    const script = parseScript((await repo.getScript(scriptId))!);
    const compiled = compileScript(script.content, (await loadScriptAssets(repo, script)).catalog, script.playerName);
    expect(compiled.problems).toEqual([]);
    const played = compiled.lines.map((l) => l.line.content).join(" ").replace(/\s+/g, " ");
    for (const f of story.frames)
      for (const l of f.lines) if (l.kind !== "system" && l.content.trim()) expect(played).toContain(l.content.trim().replace(/\s+/g, " "));
    expect(script.playerName).toBe("Aoi");
    // The old story is still there, untouched.
    expect((await loadLegacyStory(repo, id))!.frames).toEqual(story.frames);
  });

  it("splits text that is too long for one block without losing words", () => {
    const long = Array.from({ length: 400 }, (_, i) => `Word${i} goes here.`).join(" ");
    const parts = splitText(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(1000);
    expect(parts.join(" ")).toBe(long);
  });
});
