import fs from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";

export const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

export async function enterDemo(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("What should the characters call you?").fill(name);
  await page.getByRole("button", { name: "Enter demo" }).click();
  await expect(page).toHaveURL(/\/home$/);
}

export async function chooseFile(page: Page, trigger: Locator, file: string) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(fixture(file));
}

/** Creates a character, optionally with a main portrait and a happy expression. Returns its id. */
export async function createCharacter(page: Page, name: string, art = false) {
  await page.goto("/characters/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create character" }).click();
  await expect(page).toHaveURL(/tab=references/);
  if (art) {
    await chooseFile(page, page.getByRole("button", { name: "Upload Main portrait" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(1);
    await chooseFile(page, page.getByRole("button", { name: "Upload happy" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(2);
  }
  return /characters\/([0-9a-f-]{36})/.exec(page.url())![1];
}

/** Makes a story with these characters, the way people do, and opens its script. Returns its id. */
export async function createStory(page: Page, title: string, cast: string[] = []) {
  await page.goto("/stories/new");
  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Choose characters" }).click();
  for (const name of cast) await page.getByTestId("pick-character").filter({ hasText: name }).click();
  await page.getByRole("button", { name: "Create story" }).click();
  await expect(page).toHaveURL(/\/stories\/[0-9a-f-]{36}\/edit$/, { timeout: 15_000 });
  await expect(page.getByTestId("script-editor")).toBeVisible();
  return /stories\/([0-9a-f-]{36})/.exec(page.url())![1];
}

type DemoDoc = { characters: { id: string; name: string }[]; backgrounds: { id: string; name: string }[]; scenarios: { id: string }[]; scripts?: object[] } & Record<string, unknown>;

/** Changes the signed-in demo user's stored data directly. */
export async function editDemoData(page: Page, change: (doc: DemoDoc) => void) {
  const file = await demoFile(page);
  const doc = JSON.parse(fs.readFileSync(file, "utf8")) as DemoDoc;
  change(doc);
  fs.writeFileSync(file, JSON.stringify(doc));
}

/**
 * A story from before Scenarios were removed: it belongs to a scenario, uses
 * that scenario's places and music, and has no list of characters of its own.
 */
export async function createOlderStory(page: Page, title: string, cast: string[], locations: { name: string; background?: string; audio?: object }[] = []) {
  const [id, scenarioId, now] = [crypto.randomUUID(), crypto.randomUUID(), new Date().toISOString()];
  await editDemoData(page, (d) => {
    const idOf = (list: { id: string; name: string }[], name: string) => list.find((x) => x.name === name)!.id;
    d.scenarios.push({
      id: scenarioId,
      title,
      description: "", setting: "", worldBuilding: "", premise: "A story about meeting again.", openingSituation: "", initialConflict: "", tone: "",
      pacing: "balanced", genres: [], customGenres: [], builderMode: "guided", status: "ready",
      protagonist: null, protagonistId: null, npcRelationships: [], worldFacts: [], illustrationLinks: [], dialogueTheme: null,
      cast: cast.map((name) => ({ characterId: idOf(d.characters, name), role: "supporting", relationshipToProtagonist: "strangers", relationshipNotes: "", presentAtStart: true })),
      locations: locations.map((l, i) => ({
        id: crypto.randomUUID(), name: l.name, description: "", backgroundId: l.background ? idOf(d.backgrounds, l.background) : null, isDefault: i === 0, characterDisplay: {},
        audio: l.audio ?? { music: { mode: "keep", assetId: null, loop: true, volume: 1 }, ambience: [] },
      })),
      createdAt: now, updatedAt: now,
    } as { id: string });
    (d.scripts ??= []).push({
      id, scenarioId, title: "Untitled story", description: "", playerName: "You",
      content: { scenes: [{ id: crypto.randomUUID(), name: "Scene 1", blocks: [] }], names: {} },
      sceneCount: 1, blockCount: 0, formatVersion: 1, revision: 1, editorId: null, position: null, createdAt: now, updatedAt: now, lastPlayedAt: null,
    });
  });
  await page.goto(`/stories/${id}/edit`);
  await expect(page.getByTestId("script-editor")).toBeVisible();
  return id;
}

type BlockKind = "Character dialogue" | "Scene narration" | "Player dialogue";

/** Adds a block at the end of the open scene and writes its text. */
export async function addBlock(page: Page, kind: BlockKind, text: string, speaker?: string) {
  const n = (await page.getByTestId("block").count()) + 1;
  await page.getByTestId("add-block").getByRole("button", { name: kind }).click();
  await expect(page.getByTestId("block")).toHaveCount(n);
  const block = page.getByTestId("block").nth(n - 1);
  if (speaker) await block.getByLabel(`Who speaks in block ${n}`).selectOption({ label: speaker });
  await block.locator("textarea").fill(text);
  return block;
}

export const waitSaved = (page: Page) => expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "saved", { timeout: 10_000 });

export type Shown = { who: string; text: string };

export async function shownLine(page: Page): Promise<Shown> {
  const box = page.getByTestId("script-player").getByTestId("dialogue");
  const plate = box.getByTestId("nameplate");
  return {
    who: (await plate.count()) ? ((await plate.textContent()) ?? "").trim() : "",
    text: (await box.getByTestId("dialogue-text").getAttribute("data-text")) ?? "",
  };
}

/** Goes to the next line by clicking the scene (one click shows the whole line, one moves on). */
export async function clickOn(page: Page) {
  const player = page.getByTestId("script-player");
  const at = await player.getAttribute("data-line");
  for (let i = 0; i < 4 && (await player.getAttribute("data-line")) === at; i++) await player.getByTestId("dialogue").click();
  await expect(player).not.toHaveAttribute("data-line", at!);
}

/** Reads a story to its end by clicking. */
export async function readStory(page: Page): Promise<Shown[]> {
  const out: Shown[] = [];
  const player = page.getByTestId("script-player");
  await expect(player).toBeVisible();
  const total = Number(await player.getAttribute("data-lines"));
  while (Number(await player.getAttribute("data-line")) < total) {
    out.push(await shownLine(page));
    await clickOn(page);
  }
  await expect(page.getByTestId("story-end")).toBeVisible();
  return out;
}

/** What the audio engine is doing (its own inspector, so the checks see real audio elements). */
export const inspectAudio = <T,>(page: Page) =>
  page.evaluate(() => (window as unknown as { __animeverseAudio?: { inspect(): unknown } }).__animeverseAudio?.inspect() ?? null) as Promise<T | null>;

async function demoUser(page: Page) {
  const cookie = (await page.context().cookies()).find((c) => c.name === "av_demo_session")!;
  return (JSON.parse(Buffer.from(cookie.value.split(".")[0], "base64url").toString()) as { uid: string }).uid;
}
async function demoFile(page: Page) {
  const dir = path.join(process.cwd(), process.env.E2E_DATA_DIR ?? ".demo-data/e2e", "users");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${await demoUser(page)}.json`);
}

/**
 * Gives the signed-in demo user the stories in the fixture: three
 * stories (and a leftover saved replay, which nothing reads any more), written by the AI storyteller this app used to have.
 */
export async function seedEarlierStories(page: Page) {
  const doc = JSON.parse(fs.readFileSync(fixture("legacy-ai-stories.json"), "utf8"));
  doc.profile.id = await demoUser(page);
  fs.writeFileSync(await demoFile(page), JSON.stringify(doc));
}
