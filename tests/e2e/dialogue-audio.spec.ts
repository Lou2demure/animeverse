import { expect, test, type Locator, type Page } from "@playwright/test";
import { addBlock, chooseFile, clickOn, createScenario, enterDemo, shownLine, waitSaved, writeStory } from "./helpers";

/**
 * Dialogue audio: recordings and short voice clips the creator uploads for
 * single text blocks in the script editor, and how the player plays them.
 * Reads what actually played from the audio engine's inspector.
 */

type Inspect = {
  status: string;
  voiceLog: string[];
  ui: string[];
  line: { id: string; kind: string; key: string; volume: number; paused: boolean } | null;
  lineState: { key: string; id: string; state: string } | null;
  lineLog: string[];
  linePreloads: string[];
  preview: { src: string; paused: boolean } | null;
};
const inspect = (page: Page) =>
  page.evaluate(() => (window as unknown as { __animeverseAudio?: { inspect(): unknown } }).__animeverseAudio?.inspect() ?? null) as Promise<Inspect | null>;
const lineLog = async (page: Page) => (await inspect(page))?.lineLog ?? [];
const voiceLog = async (page: Page) => (await inspect(page))?.voiceLog ?? [];

async function attach(block: Locator, page: Page, n: number, file: string, kind: "Full dialogue recording" | "Short voice clip") {
  await chooseFile(page, block.getByRole("button", { name: `Add audio to block ${n}` }), file);
  const pending = block.getByTestId("block-audio-pending");
  await expect(pending).toContainText(file);
  await pending.getByRole("radio", { name: kind }).check();
  await pending.getByRole("button", { name: "Attach" }).click();
  await expect(block.getByTestId("block-audio-attached")).toBeVisible();
  return (await block.getByTestId("block-audio-editor").getAttribute("data-attached"))!;
}

test.describe("Dialogue audio on text blocks", () => {
  test.use({ actionTimeout: 10_000 });
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("upload, preview, replace, remove → plays with its block, once per visit → settings → persists, no AI", async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const outside: string[] = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url()) && (new URL(r.url()).hostname !== "localhost" || r.url().includes("/api/ai"))) outside.push(r.url());
    });

    await enterDemo(page, "Rin");
    // Kobato also has an automatic voice clip, to show a block's own audio takes its place.
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Kobato Hasegawa");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/\/characters\/[0-9a-f-]{36}\/edit/);
    const kobato = /characters\/([0-9a-f-]{36})/.exec(page.url())![1];
    await page.goto(`/characters/${kobato}/edit?tab=voice`);
    await chooseFile(page, page.getByRole("button", { name: "Add Normal clips" }), "kobato-normal-1.wav");
    await expect(page.getByTestId("voice-clip")).toHaveCount(1);
    await page.goto("/settings");
    await page.getByTestId("audio-settings").locator("#voice-frequency").selectOption("every");
    await expect(page.getByTestId("audio-settings").getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    // The settings page shows the new channel next to the others.
    await expect(page.getByRole("checkbox", { name: "Dialogue audio on" })).toBeChecked();
    await expect(page.locator("#vol-dialogue")).toHaveValue("100");

    await createScenario(page, "Morning", ["Kobato Hasegawa"]);
    const storyId = await writeStory(page);

    // ================= Editor: attach, preview, replace, remove =================
    const b1 = await addBlock(page, "Character dialogue", "Good morning! I've been waiting for you.", "Kobato Hasegawa");
    await expect(b1.getByTestId("block-audio-editor")).toBeVisible();
    // Choose a file: it can be heard before it is attached.
    await chooseFile(page, b1.getByRole("button", { name: "Add audio to block 1" }), "kobato_greeting.wav");
    const pending = b1.getByTestId("block-audio-pending");
    await expect(pending).toContainText("kobato_greeting.wav");
    await expect(pending).toContainText("0:03");
    await pending.getByRole("button", { name: "Play the chosen file kobato_greeting.wav" }).click();
    await expect.poll(async () => (await inspect(page))?.preview?.src ?? "").toMatch(/^blob:/);
    await expect(pending.getByRole("radio", { name: "Full dialogue recording" })).toBeChecked();
    await pending.getByRole("button", { name: "Attach" }).click();
    await expect(b1.getByTestId("block-audio-name")).toHaveText("kobato greeting");
    await expect(b1.getByTestId("block-audio-editor")).toHaveAttribute("data-kind", "recording");
    // The automatic voice choice gives way to the block's own audio.
    await expect(b1.getByTestId("line-voice")).toHaveCount(0);
    const greeting = (await b1.getByTestId("block-audio-editor").getAttribute("data-attached"))!;
    await b1.getByRole("button", { name: "Play kobato greeting" }).click();
    await expect.poll(async () => (await inspect(page))?.preview?.src ?? "").toContain("/api/files/audio-assets/");

    const b2 = await addBlock(page, "Scene narration", "She laughs.");
    const laugh = await attach(b2, page, 2, "laugh.wav", "Short voice clip");
    await expect(b2.getByTestId("block-audio-editor")).toHaveAttribute("data-kind", "clip");

    await addBlock(page, "Scene narration", "A quiet morning.");
    const b4 = await addBlock(page, "Character dialogue", "See you after class.", "Kobato Hasegawa");
    const first = await attach(b4, page, 4, "aoi-normal.wav", "Full dialogue recording");
    // Replace: a new file, previewed first, then used.
    await chooseFile(page, b4.getByRole("button", { name: "Replace the audio of block 4" }), "kobato_greeting_take2.wav");
    await b4.getByTestId("block-audio-pending").getByRole("button", { name: "Use this file" }).click();
    await expect(b4.getByTestId("block-audio-name")).toHaveText("kobato greeting take2");
    expect(await b4.getByTestId("block-audio-editor").getAttribute("data-attached")).not.toBe(first);
    // Switch its use, then remove it: the block keeps working without audio.
    await b4.getByRole("radio", { name: "Short voice clip" }).check();
    await expect(b4.getByTestId("block-audio-editor")).toHaveAttribute("data-kind", "clip");
    await b4.getByRole("button", { name: "Remove the audio of block 4" }).click();
    await expect(b4.getByTestId("block-audio-editor")).toHaveAttribute("data-attached", "");
    await expect(b4.getByRole("button", { name: "Add audio to block 4" })).toBeVisible();
    // A file that isn't audio is refused before anything is uploaded.
    await chooseFile(page, b4.getByRole("button", { name: "Add audio to block 4" }), "hikari.png");
    await expect(b4.getByTestId("block-audio-error")).toContainText("isn't a sound file");

    // ================= Saved with the story =================
    await waitSaved(page);
    await page.reload();
    await expect(page.getByTestId("block")).toHaveCount(4);
    const chips = page.getByTestId("block-audio-chip");
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toHaveText("Recording: kobato greeting");
    await expect(chips.nth(1)).toHaveText("Voice clip: laugh");

    // The editor's preview plays it too.
    await page.getByRole("button", { name: "Preview from block 1" }).click();
    await expect(page.getByTestId("preview")).toBeVisible();
    await expect.poll(async () => (await lineLog(page)).at(-1)).toBe(`recording:${greeting}`);
    await page.getByRole("button", { name: "Back to editor" }).first().click();
    await expect(page.getByTestId("preview")).toHaveCount(0);
    await expect.poll(async () => (await inspect(page))?.line ?? null).toBeNull();

    // ================= Playing =================
    await page.goto(`/play/${storyId}?from=start`);
    const player = page.getByTestId("script-player");
    await expect(player).toBeVisible();
    // A click that doesn't move on (where the browser wants one before sound) never skips the line's audio.
    await page.getByRole("heading", { level: 1 }).click();
    // 1. The recording plays as the line appears, and no automatic voice plays over it.
    await expect.poll(async () => (await inspect(page))?.line?.id).toBe(greeting);
    await expect(page.getByTestId("block-audio")).toHaveAttribute("data-state", "playing");
    expect(await lineLog(page)).toEqual([`recording:${greeting}`]);
    expect(await voiceLog(page)).toEqual([]);
    // Only the next blocks' audio is fetched ahead.
    expect((await inspect(page))!.linePreloads).toHaveLength(1);
    // 2. Re-rendering (opening and closing the backlog, the sound menu) never restarts it.
    await page.getByRole("button", { name: "Backlog" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Audio settings" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await page.waitForTimeout(300);
    expect(await lineLog(page)).toEqual([`recording:${greeting}`]);

    // 3. The next block stops the recording and plays its clip.
    await clickOn(page);
    expect((await shownLine(page)).text).toBe("She laughs.");
    await expect.poll(async () => (await inspect(page))?.line?.id).toBe(laugh);
    expect(await lineLog(page)).toEqual([`recording:${greeting}`, `clip:${laugh}`]);
    // 4. A block without audio plays nothing of its own; Kobato's automatic voice is back on his next line.
    await clickOn(page);
    await expect(page.getByTestId("block-audio")).toHaveCount(0);
    await clickOn(page);
    expect((await shownLine(page)).text).toBe("See you after class.");
    await expect.poll(async () => (await voiceLog(page)).length).toBe(1);
    expect(await lineLog(page)).toHaveLength(2);

    // 5. Coming back to a block on purpose plays it again.
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Previous line" }).click();
    expect((await shownLine(page)).text).toBe("Good morning! I've been waiting for you.");
    await expect.poll(async () => (await lineLog(page)).at(-1)).toBe(`recording:${greeting}`);
    expect((await lineLog(page)).filter((l) => l === `recording:${greeting}`)).toHaveLength(2);

    // ================= Settings: dialogue audio on its own =================
    const audioMenu = async (change: (dialog: Locator) => Promise<unknown>) => {
      await page.getByRole("button", { name: "Audio settings" }).click();
      const dialog = page.getByRole("dialog");
      await change(dialog);
      await expect(dialog.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
      await dialog.getByRole("button", { name: "Close" }).click();
    };
    await audioMenu((d) => d.locator("#vol-dialogue").fill("50"));
    await page.getByRole("button", { name: /Play this line's audio/ }).click();
    // master 80% × dialogue 50%
    await expect.poll(async () => (await inspect(page))?.line?.volume).toBeCloseTo(0.4, 2);
    const uiBefore = (await inspect(page))!.ui.length;
    await audioMenu(async (d) => {
      // The other channels are untouched.
      await expect(d.locator("#vol-music")).toHaveValue("70");
      await expect(d.locator("#vol-voice")).toHaveValue("90");
      await d.getByRole("checkbox", { name: "Dialogue audio on" }).uncheck({ force: true });
    });
    // Interface sounds still play (the menu buttons).
    expect((await inspect(page))!.ui.length).toBeGreaterThan(uiBefore);
    await expect(page.getByTestId("block-audio")).toHaveAttribute("data-state", "off");
    const quietFrom = (await lineLog(page)).length;
    await clickOn(page);
    expect((await shownLine(page)).text).toBe("She laughs.");
    await page.waitForTimeout(300);
    expect((await lineLog(page)).length).toBe(quietFrom);
    await audioMenu((d) => d.getByRole("checkbox", { name: "Dialogue audio on" }).check({ force: true }));

    // ================= Rapid advancing: only the block on screen plays =================
    await page.goto(`/play/${storyId}?from=start`);
    await page.getByRole("heading", { level: 1 }).click();
    await expect.poll(async () => (await inspect(page))?.line?.id).toBe(greeting);
    for (let i = 0; i < 6; i++) await player.getByTestId("dialogue").click();
    await page.waitForTimeout(400);
    const after = (await inspect(page))!;
    expect(after.line === null || after.line.id === laugh).toBe(true);

    // ================= Autoplay refused by the browser: a play button instead =================
    const strict = await page.context().newPage();
    await strict.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "userActivation", { get: () => ({ hasBeenActive: false, isActive: false }) });
      // Refuse play() until the reader clicks, like a strict browser.
      const real = HTMLMediaElement.prototype.play;
      let clicked = false;
      window.addEventListener("pointerdown", () => (clicked = true), { capture: true });
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        return clicked ? real.call(this) : Promise.reject(new DOMException("blocked", "NotAllowedError"));
      };
    });
    await strict.goto(`/play/${storyId}?from=start`);
    const control = strict.getByTestId("block-audio");
    await expect(control).toHaveAttribute("data-state", "blocked");
    await expect(control).toContainText("Press play to hear this line.");
    // Nothing retries by itself.
    await strict.waitForTimeout(500);
    expect(await lineLog(strict)).toEqual([]);
    await control.getByRole("button", { name: "Play this line's audio" }).click();
    await expect.poll(async () => await lineLog(strict)).toEqual([`recording:${greeting}`]);
    await expect(control).not.toHaveAttribute("data-state", "blocked");
    await strict.close();

    // The files count toward audio storage but stay out of the audio library.
    await page.goto("/assets?tab=audio");
    await expect(page.getByTestId("audio-usage-dialogue")).toContainText("Includes 4 dialogue recordings");

    expect(outside).toEqual([]);
    expect(errors).toEqual([]);
  });
});
