import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phase 2: character voice barks. Voice libraries in the character editor,
 * automatic emotional clip choice in the player, manual choices per line,
 * the frequency / volume / on-off settings, skip, auto and rapid advancing,
 * and replays. Reads what actually played from the audio engine's inspector.
 */

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

type Inspect = {
  status: string;
  voice: { clipId: string; characterId: string; lineKey: string; volume: number; paused: boolean } | null;
  voiceLog: string[];
};
const inspect = (page: Page) =>
  page.evaluate(() => (window as unknown as { __animeverseAudio?: { inspect(): unknown } }).__animeverseAudio?.inspect() ?? null) as Promise<Inspect | null>;
const voiceLog = async (page: Page) => (await inspect(page))?.voiceLog ?? [];

async function chooseFiles(page: Page, trigger: Locator, files: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(files.map(fixture));
}

async function createCharacter(page: Page, name: string) {
  await page.goto("/characters/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Create character" }).click();
  await expect(page).toHaveURL(/\/characters\/[0-9a-f-]{36}\/edit/);
  return /characters\/([0-9a-f-]{36})/.exec(page.url())![1];
}

async function openVoiceTab(page: Page, id: string) {
  await page.goto(`/characters/${id}/edit?tab=voice`);
  await expect(page.getByTestId("voice-library")).toBeVisible();
}

const category = (page: Page, label: string) => page.getByRole("tablist", { name: "Voice categories" }).getByRole("tab", { name: new RegExp(`^${label} \\(`) });

/** Advances one line (click), waiting for the next line to show. Returns the speaker's name on the new line. */
async function nextLine(page: Page) {
  const text = page.getByTestId("dialogue-text");
  const before = await text.getAttribute("data-text");
  for (let i = 0; i < 3; i++) {
    await page.getByTestId("dialogue").click();
    if ((await text.getAttribute("data-text")) !== before) break;
  }
  return (await page.getByTestId("nameplate").textContent().catch(() => ""))?.trim() ?? "";
}

async function finishTurn(page: Page) {
  const panel = page.getByTestId("action-panel");
  for (let i = 0; i < 40 && !(await panel.isVisible()); i++) await page.getByTestId("dialogue").click();
  await expect(panel).toBeVisible();
}

async function continueStory(page: Page, nextTurn: number) {
  await finishTurn(page);
  await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
  await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(nextTurn), { timeout: 15_000 });
}

test.describe("Phase 2: character voice barks", () => {
  test.use({ actionTimeout: 10_000 });
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("voice libraries → automatic emotional barks → manual choices → settings, skip, auto, rapid advance → replay", async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Rin");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    // ================= Voice libraries =================
    const kobato = await createCharacter(page, "Kobato");
    await openVoiceTab(page, kobato);
    await expect(page.getByTestId("voice-total")).toHaveText(/0 clips/);
    await expect(category(page, "Normal")).toHaveAttribute("aria-selected", "true");

    // Several Normal clips at once
    await chooseFiles(page, page.getByRole("button", { name: "Add Normal clips" }), ["kobato-normal-1.wav", "kobato-normal-2.wav", "kobato-extra.wav"]);
    const progress = page.getByTestId("voice-upload-progress");
    await expect(progress).toContainText("kobato-normal-1.wav added");
    await expect(progress).toContainText("kobato-extra.wav added");
    await expect(page.getByTestId("voice-clip")).toHaveCount(3);
    await expect(category(page, "Normal")).toHaveText("Normal (3)");
    await expect(page.getByTestId("voice-clip").first().getByTestId("voice-duration")).toHaveText("0:01");

    // A Happy clip
    await category(page, "Happy").click();
    await expect(page.getByTestId("voice-empty")).toContainText("No happy clips yet. Lines with this emotion use a Normal clip for now.");
    await chooseFiles(page, page.getByRole("button", { name: "Add Happy clips" }), ["kobato-happy.wav"]);
    await expect(page.getByTestId("voice-clip")).toHaveCount(1);
    await expect(category(page, "Happy")).toHaveText("Happy (1)");
    const happyId = (await page.getByTestId("voice-clip").getAttribute("data-id"))!;

    // Rename, preview
    await page.getByLabel("Name of kobato happy").fill("Kobato_Happy_01");
    await page.getByLabel("Name of kobato happy").press("Enter");
    await expect(page.getByTestId("voice-clip").getByText("Saved")).toBeVisible();
    await page.getByRole("button", { name: "Play Kobato_Happy_01" }).click();
    await expect(page.getByRole("button", { name: "Pause Kobato_Happy_01" })).toBeVisible();
    await page.getByRole("button", { name: "Pause Kobato_Happy_01" }).click();

    // Move a clip to another emotion, replace its file, delete it
    await category(page, "Normal").click();
    await page.getByLabel("Emotion of kobato extra").selectOption("shy");
    await expect(page.getByTestId("voice-clip")).toHaveCount(2);
    await expect(category(page, "Shy")).toHaveText("Shy (1)");
    await category(page, "Shy").click();
    await chooseFiles(page, page.getByRole("button", { name: "Replace kobato extra" }), ["aoi-normal.wav"]);
    await expect(page.getByTestId("voice-clip").getByText("File replaced")).toBeVisible();
    await page.getByRole("button", { name: "Delete kobato extra" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("voice-empty")).toBeVisible();
    await expect(category(page, "Shy")).toHaveText("Shy (0)");

    // Test the voice: Angry has no clips, so a Normal one plays
    await page.getByLabel("Test the voice").selectOption("angry");
    await page.getByRole("button", { name: "Play a line" }).click();
    await expect(page.getByTestId("test-voice-result")).toContainText("No angry clips, so");
    await expect(page.getByTestId("test-voice-result")).toContainText("(Normal) played");
    expect((await voiceLog(page)).at(-1)).toMatch(new RegExp(`^${kobato}:`));

    // Persists after a refresh
    await page.reload();
    await expect(page.getByTestId("voice-total")).toHaveText(/3 clips/);
    await expect(category(page, "Normal")).toHaveText("Normal (2)");
    await expect(category(page, "Happy")).toHaveText("Happy (1)");
    const normalIds = await page.getByTestId("voice-clip").evaluateAll((els) => els.map((e) => e.getAttribute("data-id")!));
    await category(page, "Happy").click();
    await expect(page.getByTestId("voice-clip")).toContainText("Kobato_Happy_01");

    // A second character with their own library
    const aoi = await createCharacter(page, "Aoi");
    await openVoiceTab(page, aoi);
    await chooseFiles(page, page.getByRole("button", { name: "Add Normal clips" }), ["aoi-normal.wav"]);
    await expect(page.getByTestId("voice-clip")).toHaveCount(1);
    const aoiClip = (await page.getByTestId("voice-clip").getAttribute("data-id"))!;
    const owner: Record<string, string> = { [happyId]: kobato, [aoiClip]: aoi, ...Object.fromEntries(normalIds.map((id) => [id, kobato])) };

    // Character voices count toward audio storage, but stay out of the Audio library
    await page.goto("/assets?tab=audio");
    await expect(page.getByTestId("audio-usage-voice")).toContainText("Includes 4 character voice clips");
    await expect(page.getByText("No sounds yet")).toBeVisible();

    // ================= Settings: every line, for a predictable test =================
    await page.goto("/settings");
    const panel = page.getByTestId("audio-settings");
    await expect(panel.locator("#voice-frequency")).toHaveValue("occasionally");
    await panel.locator("#voice-frequency").selectOption("every");
    await expect(panel.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });

    // ================= A story with both =================
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Remembered");
    await page.getByLabel("Story premise").fill("Kobato and Aoi meet again after a long time.");
    await page.getByRole("button", { name: /Protagonist/ }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: /Cast/ }).click();
    await page.getByRole("button", { name: /Kobato/ }).click();
    await page.getByRole("button", { name: /Aoi/ }).click();
    await page.getByRole("button", { name: /Opening/ }).click();
    await page.getByLabel("Opening situation").fill("Kobato waits by the station.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const playUrl = page.url();
    await page.getByTestId("dialogue").click(); // first interaction

    // Play a few turns: every voiced line uses the speaker's own clips
    const ids = { Kobato: kobato, Aoi: aoi } as Record<string, string>;
    const spokenBy = new Set<string>();
    for (const turn of [2, 3, 4]) {
      const startLog = (await voiceLog(page)).length;
      let lines = 0;
      const panelEl = page.getByTestId("action-panel");
      while (!(await panelEl.isVisible()) && lines < 30) {
        const name = await nextLine(page);
        lines++;
        if (ids[name]) {
          // The engine logs "<character>:<clip>" for each line that spoke.
          await expect.poll(async () => (await voiceLog(page)).length, { timeout: 3_000 }).toBeGreaterThan(startLog);
        }
      }
      const log = (await voiceLog(page)).slice(startLog);
      for (const entry of log) {
        const [characterId, clipId] = entry.split(":");
        expect(owner[clipId]).toBe(characterId);
        spokenBy.add(characterId);
      }
      expect(log.length).toBeLessThanOrEqual(lines + 1);
      await continueStory(page, turn);
    }
    expect(spokenBy).toEqual(new Set([kobato, aoi]));
    // Kobato's two Normal clips are never played twice in a row
    const kobatoNormals = (await voiceLog(page)).filter((e) => e.startsWith(kobato)).map((e) => e.split(":")[1]).filter((id) => normalIds.includes(id));
    for (let i = 1; i < kobatoNormals.length; i++) expect(kobatoNormals[i]).not.toBe(kobatoNormals[i - 1]);

    // ================= Manual choice for one line =================
    let kobatoLine = "";
    for (let i = 0; i < 30; i++) {
      if ((await page.getByTestId("line-voice").isVisible()) && (await page.getByTestId("nameplate").textContent())?.includes("Kobato")) {
        kobatoLine = (await page.getByTestId("dialogue-text").getAttribute("data-text")) ?? "";
        break;
      }
      if (await page.getByTestId("action-panel").isVisible()) await continueStory(page, Number(await page.getByTestId("play-screen").getAttribute("data-turn")) + 1);
      else await nextLine(page);
    }
    expect(kobatoLine).not.toBe("");
    const select = page.getByLabel("Voice for this line");
    await expect(select).toHaveValue("");
    await select.selectOption(happyId);
    await expect(page.getByTestId("line-voice")).toHaveAttribute("data-saved", happyId);
    await expect.poll(async () => (await voiceLog(page)).at(-1)).toBe(`${kobato}:${happyId}`);
    // Saved with the story: after a reload the same line still has it, and it plays
    await page.reload();
    for (let i = 0; i < 30 && (await page.getByTestId("dialogue-text").getAttribute("data-text")) !== kobatoLine; i++) await nextLine(page);
    await expect(page.getByLabel("Voice for this line")).toHaveValue(happyId);
    await expect.poll(async () => (await voiceLog(page)).at(-1)).toBe(`${kobato}:${happyId}`);
    // Back to automatic
    await page.getByLabel("Voice for this line").selectOption("");
    await expect(page.getByTestId("line-voice")).toHaveAttribute("data-saved", "");
    await page.reload();
    for (let i = 0; i < 30 && (await page.getByTestId("dialogue-text").getAttribute("data-text")) !== kobatoLine; i++) await nextLine(page);
    await expect(page.getByLabel("Voice for this line")).toHaveValue("");

    // ================= Volume and turning voices off (player's Audio menu) =================
    await page.getByRole("button", { name: "Audio settings" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.locator("#vol-voice").fill("50");
    await expect(dialog.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Play this line's voice" }).click();
    // master 80% × voice 50%
    await expect.poll(async () => (await inspect(page))?.voice?.volume).toBeCloseTo(0.4, 2);
    // Music, effects and ambience settings are untouched
    await page.getByRole("button", { name: "Audio settings" }).click();
    dialog = page.getByRole("dialog");
    await expect(dialog.locator("#vol-music")).toHaveValue("70");
    await dialog.getByRole("checkbox", { name: "Character voices on" }).uncheck({ force: true });
    await expect(dialog.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole("button", { name: "Close" }).click();
    const silentFrom = (await voiceLog(page)).length;
    const turnNow = Number(await page.getByTestId("play-screen").getAttribute("data-turn"));
    await continueStory(page, turnNow + 1);
    await finishTurn(page);
    expect((await voiceLog(page)).length).toBe(silentFrom);
    await page.getByRole("button", { name: "Audio settings" }).click();
    await page.getByRole("dialog").getByRole("checkbox", { name: "Character voices on" }).check({ force: true });
    await expect(page.getByRole("dialog").getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    // ================= Skip: lands on the last line without speaking =================
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(turnNow + 2), { timeout: 15_000 });
    await nextLine(page);
    const beforeSkip = (await voiceLog(page)).length;
    await page.getByRole("button", { name: "Skip to choices" }).click();
    await expect(page.getByTestId("action-panel")).toBeVisible();
    await page.waitForTimeout(300);
    expect((await voiceLog(page)).length).toBe(beforeSkip);
    expect((await inspect(page))?.voice).toBeNull();

    // ================= Rapid advancing: one voice at a time, no errors =================
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(turnNow + 3), { timeout: 15_000 });
    const beforeRapid = (await voiceLog(page)).length;
    for (let i = 0; i < 10; i++) await page.getByTestId("dialogue").click({ delay: 0 });
    const after = (await voiceLog(page)).length;
    expect(after - beforeRapid).toBeLessThanOrEqual(10);
    const now = await inspect(page);
    expect(now?.voice === null || typeof now?.voice?.clipId === "string").toBe(true);

    // ================= Auto: lines move on by themselves, characters still speak =================
    await finishTurn(page);
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(turnNow + 4), { timeout: 15_000 });
    const beforeAuto = (await voiceLog(page)).length;
    await page.getByRole("button", { name: "Auto" }).click();
    await expect(page.getByTestId("action-panel")).toBeVisible({ timeout: 30_000 });
    expect((await voiceLog(page)).length).toBeGreaterThan(beforeAuto);
    await page.getByRole("button", { name: "Auto" }).click();

    // ================= Replay: voices play, and a line's voice can be chosen there too =================
    await page.goto(playUrl);
    await page.getByRole("button", { name: "Convert current playthrough to script" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save as script" }).click();
    await expect(page.getByTestId("converted-notice")).toContainText("Saved as a script");
    await page.goto("/stories");
    await page.getByTestId("recording-card").filter({ hasText: "Saved at scene" }).getByRole("link", { name: "Replay" }).click();
    await expect(page).toHaveURL(/\/replay\/[0-9a-f-]{36}/);
    const replayUrl = page.url().replace(/\?.*$/, "");
    const beforeReplay = (await voiceLog(page)).length;
    let replayKobato = "";
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Space");
      if ((await page.getByTestId("line-voice").isVisible()) && (await page.getByTestId("nameplate").textContent())?.includes("Kobato")) {
        replayKobato = (await page.getByTestId("dialogue-text").getAttribute("data-text")) ?? "";
        break;
      }
    }
    expect(replayKobato).not.toBe("");
    await expect.poll(async () => (await voiceLog(page)).length).toBeGreaterThan(beforeReplay);
    await page.getByLabel("Voice for this line").selectOption(happyId);
    await expect(page.getByTestId("line-voice")).toHaveAttribute("data-saved", happyId);
    await expect.poll(async () => (await voiceLog(page)).at(-1)).toBe(`${kobato}:${happyId}`);
    await page.goto(`${replayUrl}?from=start`);
    for (let i = 0; i < 80 && (await page.getByTestId("dialogue-text").getAttribute("data-text")) !== replayKobato; i++) await page.keyboard.press("Space");
    await expect(page.getByLabel("Voice for this line")).toHaveValue(happyId);

    expect(errors).toEqual([]);
  });

  test("a character without voice clips just shows their dialogue", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Sora");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);
    await createCharacter(page, "Hikari");
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Silent");
    await page.getByLabel("Story premise").fill("No voices.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /Protagonist/ }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: /Cast/ }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: /Opening/ }).click();
    await page.getByLabel("Opening situation").fill("A quiet morning.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    await finishTurn(page);
    expect(await voiceLog(page)).toEqual([]);
    await expect(page.getByTestId("line-voice")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
