import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phase 1 audio: the Audio library, scene music and environmental sounds,
 * crossfades between scenes, interface sounds, settings that persist, the
 * autoplay gate, and audio in replays. Runs in demo mode (local storage).
 *
 * What is playing is read from the engine's own inspector
 * (window.__animeverseAudio.inspect()), so the checks see the real audio
 * elements: their file, loop flag, volume and paused state.
 */

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

type Voice = { id: string; src: string; channel: string; loop: boolean; volume: number; paused: boolean; leaving: boolean; failed: boolean };
type Inspect = {
  status: string;
  sceneKey: string | null;
  started: number;
  music: Voice | null;
  ambience: Voice[];
  leaving: Voice[];
  ui: string[];
  preview: { src: string; volume: number; paused: boolean } | null;
};

const inspect = (page: Page) =>
  page.evaluate(() => (window as unknown as { __animeverseAudio?: { inspect(): unknown } }).__animeverseAudio?.inspect() ?? null) as Promise<Inspect | null>;

async function chooseFiles(page: Page, trigger: Locator, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(files);
}

async function skipToEnd(page: Page) {
  const skip = page.getByRole("button", { name: "Skip to choices" });
  if (await skip.isEnabled()) await skip.click();
}

async function say(page: Page, text: string, nextTurn: number) {
  await skipToEnd(page);
  await page.getByPlaceholder("Or write what you say or do…").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(nextTurn), { timeout: 15_000 });
}

async function rowId(page: Page, name: string) {
  const id = await page.getByTestId("audio-row").filter({ hasText: name }).getAttribute("data-id");
  expect(id).toBeTruthy();
  return id!;
}

test.describe("Phase 1: audio", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow; the player's audio controls are covered by the responsive checks");

  test("library → scene music and ambience → transitions, settings, interface sounds, autoplay gate and replay", async ({ page, context }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Rin");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    // ================= Audio library =================
    await page.goto("/assets?tab=audio");
    const library = page.getByTestId("audio-library");
    await expect(library).toBeVisible();
    await expect(library.getByText("No sounds yet")).toBeVisible();
    const progress = page.getByTestId("audio-upload-progress");
    const upload = page.getByRole("button", { name: "Upload sounds" });

    // Two music tracks at once
    await chooseFiles(page, upload, [fixture("morning-theme.wav"), fixture("library-theme.wav")]);
    await expect(progress).toContainText("morning-theme.wav uploaded");
    await expect(progress).toContainText("library-theme.wav uploaded");
    await expect(page.getByTestId("audio-row")).toHaveCount(2);
    const morningRow = page.getByTestId("audio-row").filter({ hasText: "morning theme" });
    await expect(morningRow.getByTestId("audio-duration")).toHaveText("0:03");
    await expect(page.getByTestId("audio-row").filter({ hasText: "library theme" }).getByTestId("audio-duration")).toHaveText("0:04");

    // Environmental and interface sounds go to their categories
    await page.getByLabel("Category for new sounds").selectOption({ label: "Environmental sounds" });
    await chooseFiles(page, upload, fixture("rain.wav"));
    await expect(progress).toContainText("rain.wav uploaded");
    await page.getByLabel("Category for new sounds").selectOption({ label: "Interface sound effects" });
    await chooseFiles(page, upload, fixture("chime.wav"));
    await expect(progress).toContainText("chime.wav uploaded");
    await expect(page.getByTestId("audio-row")).toHaveCount(4);

    // The same bytes under another name are not stored twice; a fake MP3 is refused
    await chooseFiles(page, upload, [
      { name: "morning-copy.wav", mimeType: "audio/wav", buffer: fs.readFileSync(fixture("morning-theme.wav")) },
      { name: "not-audio.mp3", mimeType: "audio/mpeg", buffer: fs.readFileSync(fixture("not-audio.mp3")) },
    ]);
    await expect(progress).toContainText("morning-copy.wav: already in your library as \"morning theme\"");
    await expect(progress).toContainText("not-audio.mp3: That isn't a supported sound file. Use MP3, WAV, OGG or M4A.");
    await expect(page.getByTestId("audio-row")).toHaveCount(4);
    await expect(page.getByTestId("audio-usage")).toContainText(/\/ 250(\.0)? MB/);

    // Category tabs
    await page.getByRole("tab", { name: /^Environmental sounds/ }).click();
    await expect(page.getByTestId("audio-row")).toHaveCount(1);
    await page.getByRole("tab", { name: /^Background music/ }).click();
    await expect(page.getByTestId("audio-row")).toHaveCount(2);
    await page.getByRole("tab", { name: /^All/ }).click();
    await expect(page.getByTestId("audio-row")).toHaveCount(4);

    // Preview with play / pause
    await morningRow.getByRole("button", { name: "Play morning theme" }).click();
    await expect(morningRow.getByRole("button", { name: "Pause morning theme" })).toBeVisible();
    await expect.poll(async () => (await inspect(page))?.preview?.paused).toBe(false);
    await morningRow.getByRole("button", { name: "Pause morning theme" }).click();
    await expect(morningRow.getByRole("button", { name: "Play morning theme" })).toBeVisible();
    await expect.poll(async () => (await inspect(page))?.preview).toBeNull();

    // Rename and tag
    await page.getByRole("button", { name: "Edit rain" }).click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Soft rain");
    await dialog.getByRole("button", { name: "Save details" }).click();
    await expect(dialog.getByText("Saved", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("audio-row").filter({ hasText: "Soft rain" })).toHaveCount(1);

    // Replace a file: same row, new duration
    await page.getByRole("button", { name: "Edit chime" }).click();
    dialog = page.getByRole("dialog");
    await chooseFiles(page, dialog.getByRole("button", { name: "Replace file" }), fixture("rain.wav"));
    await expect(dialog.getByText("File replaced.")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("audio-row").filter({ hasText: "chime" }).getByTestId("audio-duration")).toHaveText("0:02");

    const morningId = await rowId(page, "morning theme");
    const libraryId = await rowId(page, "library theme");
    const rainId = await rowId(page, "Soft rain");
    const chimeId = await rowId(page, "chime");

    // ================= Scene audio in the scenario editor =================
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);

    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Rainy Gate");
    await page.getByLabel("Story premise").fill("Two students keep meeting at the school gate.");
    await page.getByRole("button", { name: /Protagonist/ }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: /Cast/ }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: /Visuals/ }).click();

    await page.getByRole("button", { name: "Add location" }).click();
    await page.getByLabel("Location name").fill("Gate");
    await page.getByRole("button", { name: "Add location" }).click();
    await page.getByLabel("Location name").nth(1).fill("Library");

    const toggles = page.getByTestId("scene-audio-toggle");
    await toggles.nth(0).locator("summary").click();
    await page.getByLabel("Music at Gate").selectOption("track");
    await page.getByRole("combobox", { name: "Music track for Gate" }).selectOption(morningId);
    await page.getByRole("button", { name: "Add environmental sound" }).first().click();
    await page.getByRole("combobox", { name: "New environmental sound" }).selectOption(rainId);
    await expect(page.getByTestId("ambience-row")).toHaveCount(1);

    await toggles.nth(1).locator("summary").click();
    await page.getByLabel("Music at Library").selectOption("track");
    await page.getByRole("combobox", { name: "Music track for Library" }).selectOption(libraryId);
    await expect(toggles.nth(0)).toContainText("morning theme");
    await expect(toggles.nth(1)).toContainText("library theme");

    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.reload();
    await page.getByTestId("scene-audio-toggle").nth(0).locator("summary").click();
    await expect(page.getByRole("combobox", { name: "Music track for Gate" })).toHaveValue(morningId);
    await expect(page.getByTestId("ambience-row")).toHaveCount(1);

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Opening situation").fill("Rain at the gate; Hikari waits under an umbrella.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    // ================= Playing: music follows the scene =================
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const playUrl = page.url();
    const state = page.getByTestId("audio-state");
    await expect(state).toHaveAttribute("data-status", "ready");
    await expect(state).toHaveAttribute("data-music", morningId);
    await expect(state).toHaveAttribute("data-ambience", rainId);
    await expect.poll(async () => (await inspect(page))?.music?.paused).toBe(false);
    let a = (await inspect(page))!;
    expect(a.music).toMatchObject({ id: morningId, loop: true });
    expect(a.ambience).toEqual([expect.objectContaining({ id: rainId, loop: true, paused: false })]);
    const startedAtGate = a.started;

    // Advancing dialogue never restarts the music
    for (let i = 0; i < 4; i++) await page.getByTestId("dialogue").click();
    await skipToEnd(page);
    expect((await inspect(page))!.started).toBe(startedAtGate);

    // A choice: plays the choice sound, same scene, still no restart
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "2", { timeout: 15_000 });
    expect((await inspect(page))!.ui).toContainEqual("choice:soft");
    expect((await inspect(page))!.started).toBe(startedAtGate);

    // Moving to the library crossfades to its track; the rain stops
    await say(page, "Let's go to the library.", 3);
    await expect(state).toHaveAttribute("data-music", libraryId);
    await expect(state).toHaveAttribute("data-ambience", "");
    a = (await inspect(page))!;
    expect(a.started).toBe(startedAtGate + 1);
    expect(a.music).toMatchObject({ id: libraryId, loop: true });
    await expect.poll(async () => (await inspect(page))!.leaving.length, { timeout: 5_000 }).toBe(0); // the old track faded out and was released

    // And back again
    await say(page, "Let's go to the gate.", 4);
    await expect(state).toHaveAttribute("data-music", morningId);
    await expect(state).toHaveAttribute("data-ambience", rainId);

    // ================= Mute and volume from the player =================
    await page.getByRole("button", { name: "Mute", exact: true }).click();
    await expect.poll(async () => (await inspect(page))?.music?.paused).toBe(true);
    await page.getByRole("button", { name: "Unmute" }).click();
    await expect.poll(async () => (await inspect(page))?.music?.paused).toBe(false);

    await page.getByRole("button", { name: "Audio settings" }).click();
    dialog = page.getByRole("dialog");
    await dialog.locator("#vol-music").fill("20");
    // master 80% × music 20% × track 100%
    await expect.poll(async () => (await inspect(page))?.music?.volume, { timeout: 5_000 }).toBeCloseTo(0.16, 2);
    await dialog.getByRole("checkbox", { name: "Environmental sounds on" }).uncheck({ force: true });
    await expect.poll(async () => (await inspect(page))?.ambience[0]?.paused).toBe(true);
    await expect(dialog.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole("button", { name: "Close" }).click();

    // Settings persist after a refresh, and the story's music is unchanged by them
    await page.reload();
    await page.getByTestId("dialogue").click(); // a first interaction lets the page play sound
    await expect(state).toHaveAttribute("data-music", morningId);
    await expect.poll(async () => (await inspect(page))?.music?.volume, { timeout: 5_000 }).toBeCloseTo(0.16, 2);
    expect((await inspect(page))!.ambience[0]?.paused).toBe(true);

    // ================= Settings page: interface sounds and restore =================
    await page.goto("/settings");
    const panel = page.getByTestId("audio-settings");
    await expect(panel.locator("#vol-music")).toHaveValue("20");
    await expect(panel.getByRole("checkbox", { name: "Environmental sounds on" })).not.toBeChecked();
    await panel.locator("#ui-sound-click").selectOption(`asset:${chimeId}`);
    await expect(panel.getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });
    // The chosen file plays for clicks; other actions keep the built-in sounds
    await panel.getByRole("button", { name: "Play the button click sound" }).click();
    expect((await inspect(page))!.ui.at(-1)).toBe("click:file");
    await panel.getByRole("button", { name: "Test sound effects volume" }).click();
    expect((await inspect(page))!.ui.at(-1)).toBe("confirm:soft");
    await page.goto("/settings");
    await expect(page.getByTestId("audio-settings").locator("#ui-sound-click")).toHaveValue(`asset:${chimeId}`);
    await page.getByRole("button", { name: "Restore default audio settings" }).click();
    await expect(page.getByTestId("audio-settings").locator("#vol-music")).toHaveValue("70");
    await expect(page.getByTestId("audio-settings").getByRole("checkbox", { name: "Environmental sounds on" })).toBeChecked();
    await expect(page.getByTestId("audio-settings").getByText("Saved", { exact: true })).toBeVisible({ timeout: 5_000 });

    // ================= Autoplay: no sound until the player interacts =================
    const fresh = await context.newPage();
    await fresh.addInitScript(() => {
      // Automated navigation counts as a user gesture in Chromium, so pretend this
      // is a fresh visit with no interaction yet.
      Object.defineProperty(Navigator.prototype, "userActivation", { get: () => ({ hasBeenActive: false, isActive: false }) });
      // Refuse play() like a strict browser would, and count attempts.
      const w = window as unknown as { __plays: number; __refuse: boolean };
      w.__plays = 0;
      w.__refuse = true;
      const real = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        w.__plays++;
        if (w.__refuse) return Promise.reject(new DOMException("blocked", "NotAllowedError"));
        return real.call(this);
      };
    });
    await fresh.goto(playUrl);
    const freshState = fresh.getByTestId("audio-state");
    await expect(freshState).toHaveAttribute("data-status", "locked");
    await expect(fresh.getByTestId("enable-sound")).toContainText("This scene has music.");
    expect(await fresh.evaluate(() => (window as unknown as { __plays: number }).__plays)).toBe(0);
    // The browser still refuses: we show the button and stop trying
    await fresh.getByRole("button", { name: "Enable sound" }).click();
    await expect(freshState).toHaveAttribute("data-status", "blocked");
    await expect(fresh.getByTestId("enable-sound")).toContainText("Your browser paused the sound.");
    const attempts = await fresh.evaluate(() => (window as unknown as { __plays: number }).__plays);
    await fresh.waitForTimeout(1500);
    expect(await fresh.evaluate(() => (window as unknown as { __plays: number }).__plays)).toBe(attempts);
    // Now allowed: one click starts the scene's sound
    await fresh.evaluate(() => ((window as unknown as { __refuse: boolean }).__refuse = false));
    await fresh.getByRole("button", { name: "Enable sound" }).click();
    await expect(freshState).toHaveAttribute("data-status", "ready");
    await expect(fresh.getByTestId("enable-sound")).toHaveCount(0);
    await expect.poll(async () => (await inspect(fresh))?.music?.paused).toBe(false);
    expect((await inspect(fresh))!.music?.id).toBe(morningId);
    await fresh.close();

    // ================= Replay keeps the scene audio =================
    await page.goto(playUrl);
    await page.getByRole("button", { name: "Convert current playthrough to script" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save as script" }).click();
    await expect(page.getByTestId("converted-notice")).toContainText("Saved as a script");
    await page.goto("/stories");
    await page.getByTestId("recording-card").filter({ hasText: "Saved at scene" }).getByRole("link", { name: "Replay" }).click();
    await expect(page).toHaveURL(/\/replay\/[0-9a-f-]{36}/);
    await page.keyboard.press("Space");
    const replayState = page.getByTestId("audio-state");
    await expect(replayState).toHaveAttribute("data-music", morningId);
    await expect(replayState).toHaveAttribute("data-ambience", rainId);
    let reached = false;
    for (let i = 0; i < 120 && !reached; i++) {
      await page.keyboard.press("Space");
      reached = (await replayState.getAttribute("data-music")) === libraryId;
    }
    expect(reached).toBe(true);
    await expect(replayState).toHaveAttribute("data-ambience", "");

    // ================= A deleted sound is skipped, nothing breaks =================
    await page.goto("/assets?tab=audio");
    await page.getByRole("button", { name: "Edit Soft rain" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).last().click();
    await expect(page.getByTestId("audio-row")).toHaveCount(3);
    await page.goto(playUrl);
    await page.getByTestId("dialogue").click();
    await expect(page.getByTestId("audio-state")).toHaveAttribute("data-music", morningId);
    await expect(page.getByTestId("audio-state")).toHaveAttribute("data-ambience", "");

    expect(errors).toEqual([]);
  });

  test("a story without audio plays silently with no sound prompt", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Sora");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Quiet Story");
    await page.getByLabel("Story premise").fill("Nothing to hear here.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Opening situation").fill("A quiet morning.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    await page.reload();
    await expect(page.getByTestId("audio-state")).toHaveAttribute("data-music", "");
    await expect(page.getByTestId("enable-sound")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Audio settings" })).toBeVisible();
  });
});
