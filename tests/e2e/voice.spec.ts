import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addBlock, clickOn, createScenario, enterDemo, shownLine, waitSaved, writeStory } from "./helpers";

/**
 * Phase 2: character voice barks. Voice libraries in the character editor,
 * automatic emotional clip choice in the player, manual choices per line,
 * the frequency / volume / on-off settings, skip, auto and rapid advancing.
 * Reads what actually played from the audio engine's inspector.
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

test.describe("Phase 2: character voice barks", () => {
  test.use({ actionTimeout: 10_000 });
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("voice libraries → automatic emotional barks → manual choices → settings, skip, auto, rapid advance", async ({ page }) => {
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
    await createScenario(page, "Remembered", ["Kobato", "Aoi"]);
    const storyId = await writeStory(page);
    for (const [who, text] of [
      ["Kobato", "The first train."],
      ["Kobato", "The second train."],
      ["Aoi", "The third train."],
      ["Kobato", "The fourth train."],
      ["Aoi", "The fifth train."],
    ]) await addBlock(page, "Character dialogue", text, who);
    await page.getByRole("button", { name: "Add scene", exact: true }).click();
    for (const text of ["Evening.", "Night."]) await addBlock(page, "Character dialogue", text, "Kobato");
    await waitSaved(page);
    const playUrl = `/play/${storyId}?from=start`;
    await page.goto(playUrl);
    await page.getByRole("heading", { level: 1 }).click(); // a first interaction lets the page play sound

    // Every line is voiced with the speaker's own clips
    const ids = { Kobato: kobato, Aoi: aoi } as Record<string, string>;
    const heard: string[] = [];
    for (let i = 1; i < 7; i++) {
      const before = (await voiceLog(page)).length;
      await clickOn(page);
      await expect.poll(async () => (await voiceLog(page)).length, { timeout: 3_000 }).toBe(before + 1);
      const [characterId, clipId] = (await voiceLog(page)).at(-1)!.split(":");
      expect(characterId).toBe(ids[(await shownLine(page)).who]);
      expect(owner[clipId]).toBe(characterId);
      if (characterId === kobato) heard.push(clipId);
    }
    // Kobato's two Normal clips are never played twice in a row
    expect(heard.length).toBeGreaterThan(2);
    for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1]);

    // ================= Manual choice for one line, in the editor =================
    await page.goto(`/stories/${storyId}/edit`);
    const line2 = page.getByTestId("block").nth(1);
    await line2.locator("textarea").click();
    const select = line2.getByLabel("Voice for this line");
    await expect(select).toHaveValue("");
    await select.selectOption(happyId);
    await expect(line2.getByTestId("line-voice")).toHaveAttribute("data-saved", happyId);
    await waitSaved(page);
    await page.reload();
    await line2.locator("textarea").click();
    await expect(line2.getByLabel("Voice for this line")).toHaveValue(happyId);
    const playLine2 = async () => {
      await page.goto(playUrl);
      await page.getByRole("heading", { level: 1 }).click();
      await clickOn(page);
      expect((await shownLine(page)).text).toBe("The second train.");
    };
    await playLine2();
    await expect.poll(async () => (await voiceLog(page)).at(-1)).toBe(`${kobato}:${happyId}`);

    // ================= Volume and turning voices off (player's Audio menu) =================
    const audioMenu = async (change: (dialog: Locator) => Promise<unknown>) => {
      await page.getByRole("button", { name: "Audio settings" }).click();
      const dialog = page.getByRole("dialog");
      await change(dialog);
      await expect(dialog.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
      await dialog.getByRole("button", { name: "Close" }).click();
    };
    await audioMenu((d) => d.locator("#vol-voice").fill("50"));
    await playLine2();
    // master 80% × voice 50%
    await expect.poll(async () => (await inspect(page))?.voice?.volume).toBeCloseTo(0.4, 2);
    await audioMenu(async (d) => {
      await expect(d.locator("#vol-music")).toHaveValue("70"); // the others are untouched
      await d.getByRole("checkbox", { name: "Character voices on" }).uncheck({ force: true });
    });
    const silentFrom = (await voiceLog(page)).length;
    await clickOn(page);
    await clickOn(page);
    expect((await voiceLog(page)).length).toBe(silentFrom);
    await audioMenu((d) => d.getByRole("checkbox", { name: "Character voices on" }).check({ force: true }));

    // ================= Auto: lines move on by themselves, characters still speak =================
    await page.goto(playUrl);
    await page.getByRole("heading", { level: 1 }).click();
    const beforeAuto = (await voiceLog(page)).length;
    await page.getByRole("button", { name: "Auto-play" }).click();
    await expect(page.getByTestId("story-end")).toBeVisible({ timeout: 60_000 });
    expect((await voiceLog(page)).length).toBeGreaterThan(beforeAuto + 3);

    // ================= Rapid advancing: at most one voice per line, no errors =================
    await page.getByRole("button", { name: "Play again" }).click();
    const beforeRapid = (await voiceLog(page)).length;
    for (let i = 0; i < 10; i++) await page.getByTestId("dialogue").click({ delay: 0 });
    expect((await voiceLog(page)).length - beforeRapid).toBeLessThanOrEqual(7);

    expect(errors).toEqual([]);
  });

  test("a character without voice clips just shows their dialogue", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enterDemo(page, "Sora");
    await createCharacter(page, "Hikari");
    await createScenario(page, "Silent", ["Hikari"]);
    const id = await writeStory(page);
    const block = await addBlock(page, "Character dialogue", "Can you hear me?", "Hikari");
    await expect(block.getByTestId("line-voice")).toHaveCount(0);
    await addBlock(page, "Character dialogue", "No?", "Hikari");
    await waitSaved(page);
    await page.goto(`/play/${id}`);
    await clickOn(page);
    expect(await voiceLog(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
