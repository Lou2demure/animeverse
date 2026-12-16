import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

async function chooseFile(page: Page, trigger: Locator, file: string) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(fixture(file));
}

/** Clicks through the current turn's lines until the choices appear. */
async function finishTurn(page: Page) {
  const panel = page.getByTestId("action-panel");
  for (let i = 0; i < 30 && !(await panel.isVisible()); i++) {
    await page.getByTestId("dialogue").click();
  }
  await expect(panel).toBeVisible();
}

/** Jumps to the end of the current turn (Skip is disabled once there). */
async function skipToEnd(page: Page) {
  const skip = page.getByRole("button", { name: "Skip to choices" });
  if (await skip.isEnabled()) await skip.click();
}

async function turnOf(page: Page) {
  return Number(await page.getByTestId("play-screen").getAttribute("data-turn"));
}

test.describe("Phase 3: a playable story (demo mode)", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow; mobile layout covered in foundation tests");

  test("start → choices and free text → reload resumes with memories, relationships and consequences", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Aoi");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    // A character with a main portrait and a happy expression
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await chooseFile(page, page.getByRole("button", { name: "Upload Main portrait" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(1);
    await chooseFile(page, page.getByRole("button", { name: "Upload happy" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(2);

    // A minimal ready scenario
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Seiran Mornings");
    await page.getByLabel("Story premise").fill("A transfer student and the council president keep crossing paths.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Opening situation").fill("First morning; Hikari is waiting at the gate.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    // ---- Start ----
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const playUrl = page.url();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "1");
    await expect(page.getByTestId("dialogue-text")).toHaveAttribute("data-text", /First morning/);
    await finishTurn(page);
    // Hikari is on stage with uploaded art
    const sprite = page.getByTestId("stage-character");
    await expect(sprite).toHaveAttribute("data-character", "Hikari");
    await expect(sprite.locator("img")).toBeVisible();

    // ---- Turn 2: a cold choice ----
    await page.getByTestId("choice").filter({ hasText: "Ignore Hikari" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "2", { timeout: 15_000 });
    await expect(page.getByTestId("play-status")).toContainText("Saved");
    await finishTurn(page);
    await expect(page.getByTestId("stage-character")).toHaveAttribute("data-match", /closest|neutral|portrait|any/);

    // ---- Turn 3: free text; she remembers being ignored ----
    await page.getByPlaceholder("Or write what you say or do…").fill("Sorry about earlier. Thank you for waiting for me.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "3", { timeout: 15_000 });
    const lines: string[] = [];
    const panel = page.getByTestId("action-panel");
    for (let i = 0; i < 30 && !(await panel.isVisible()); i++) {
      lines.push((await page.getByTestId("dialogue-text").getAttribute("data-text")) ?? "");
      await page.getByTestId("dialogue").click();
    }
    expect(lines.join("\n")).toContain("I haven't forgotten");
    // warm reply uses the uploaded "happy" expression
    await expect(page.getByTestId("stage-character")).toHaveAttribute("data-match", "exact");

    // Notes show memories recalled for that turn
    await page.getByRole("button", { name: "Story notes" }).click();
    const notes = page.getByTestId("story-notes");
    await expect(notes.getByTestId("memory").filter({ hasText: "Ignore Hikari" }).first()).toBeVisible();
    await expect(notes.locator("[data-used]").first()).toBeVisible();
    await expect(notes.getByTestId("flags")).toContainText("met hikari");
    await expect(notes.getByTestId("pending-threads")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    // ---- Reload: everything comes back from storage ----
    await page.reload();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "3");
    await page.getByRole("button", { name: "Backlog" }).click();
    await expect(page.getByTestId("backlog")).toContainText("Sorry about earlier");
    await expect(page.getByTestId("backlog")).toContainText("Ignore Hikari");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    // Skip jumps straight to the choices
    await page.getByRole("button", { name: "Skip to choices" }).click();
    await expect(page.getByTestId("action-panel")).toBeVisible();

    // ---- Turn 4: the earlier choice catches up ----
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "4", { timeout: 15_000 });
    // Auto mode plays the lines by itself
    await page.getByRole("button", { name: "Auto" }).click();
    await expect(page.getByTestId("action-panel")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Auto" }).click();
    const texts: string[] = [];
    await page.getByRole("button", { name: "Backlog" }).click();
    texts.push((await page.getByTestId("backlog").textContent()) ?? "");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    for (let i = 0; i < 30 && !(await panel.isVisible()); i++) {
      texts.push((await page.getByTestId("dialogue-text").getAttribute("data-text")) ?? "");
      await page.getByTestId("dialogue").click();
    }
    expect(texts.join("\n")).toMatch(/catches up with you: Hikari tells others/);
    expect(await turnOf(page)).toBe(4);

    // ---- Turn 5: chapter 1 closes ----
    await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "5", { timeout: 15_000 });
    await page.getByRole("button", { name: "Skip to choices" }).click();
    await expect(page.getByTestId("chapter-card")).toContainText("Chapter 1 complete");
    await expect(page.getByTestId("play-status")).toContainText("Chapter 2 · Turn 5");
    await page.getByRole("button", { name: "Story notes" }).click();
    await expect(page.getByTestId("chapters")).toContainText("first impressions");
    // "Previously…" recap, built from saved state
    await page.getByRole("button", { name: "Read the recap (Previously…)" }).click();
    const recap = page.getByTestId("recap");
    await expect(recap).toBeVisible();
    await expect(recap.getByTestId("recap-chapters")).toContainText(/Chapter 1: .*first impressions/i);
    await expect(recap.getByTestId("recap-bonds")).toContainText("Hikari");
    await recap.getByRole("button", { name: "Continue the story" }).click();
    await expect(recap).toBeHidden();

    // ---- Save slot at the start of chapter 2 ----
    await page.getByRole("button", { name: "Saves" }).click();
    const saves = page.getByTestId("saves");
    await saves.getByLabel("Save name").fill("Chapter two begins");
    await saves.getByRole("button", { name: "Save this point" }).click();
    await expect(saves.getByRole("status")).toContainText("Saved as “Chapter two begins”");
    await expect(saves.getByTestId("save-slot")).toHaveCount(1);
    await expect(saves.getByTestId("save-slot")).toContainText("Turn 5");
    await expect(saves.getByRole("button", { name: "Load Chapter two begins" })).toBeDisabled();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

    // ---- Branch: try another path; the original stays at turn 5 ----
    await page.getByRole("button", { name: "Branch" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Branch" }).click();
    await expect(page).not.toHaveURL(playUrl, { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1 })).toContainText("(branch, turn 5)");
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "5");
    await page.getByRole("button", { name: "Skip to choices" }).click();
    await page.getByTestId("choice").first().click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "6", { timeout: 15_000 });
    await page.getByRole("link", { name: "Open the original" }).click();
    await expect(page).toHaveURL(playUrl);
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "5");

    // ---- Branch from an earlier turn (from the backlog) ----
    await page.getByRole("button", { name: "Backlog" }).click();
    await page.getByRole("button", { name: "Branch from turn 2" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("(branch, turn 2)", { timeout: 15_000 });
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "2");
    await page.getByRole("button", { name: "Skip to choices" }).click();
    await expect(page.getByTestId("choice")).toHaveCount(3);

    // ---- The original plays on to an ending ----
    await page.goto(playUrl);
    for (const next of [6, 7]) {
      await skipToEnd(page);
      await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
      await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(next), { timeout: 15_000 });
    }
    await skipToEnd(page);
    await page.getByPlaceholder("Or write what you say or do…").fill("Goodbye, Hikari.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "8", { timeout: 15_000 });
    await skipToEnd(page);
    const ending = page.getByTestId("ending-card");
    await expect(ending).toBeVisible();
    await expect(ending).toContainText("Hikari:");
    await expect(page.getByTestId("action-panel")).toHaveCount(0);
    await expect(page.getByTestId("play-status")).toContainText("The end");
    await expect(page.getByRole("button", { name: "Branch", exact: true })).toBeDisabled();
    await page.reload();
    await skipToEnd(page);
    await ending.getByRole("button", { name: "Choose differently" }).click();
    await expect(page.getByRole("button", { name: "Branch from turn 7" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await ending.getByRole("link", { name: "Endings you’ve found" }).click();
    await expect(page.getByTestId("scenario-endings")).toContainText("1 of 4 kinds of ending");
    await expect(page.getByTestId("scenario-endings")).toContainText("Hikari:");
    await page.goto("/stories");
    await expect(page.getByTestId("ending-badge")).toHaveCount(1);

    // ---- Load the save: a copy from turn 5; the ending stays ----
    await page.goto(playUrl);
    await skipToEnd(page);
    await page.getByTestId("ending-card").getByRole("button", { name: "Load a save" }).click();
    await page.getByRole("button", { name: "Load Chapter two begins" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("(loaded: Chapter two begins)", { timeout: 15_000 });
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "5");
    await skipToEnd(page);
    await expect(page.getByTestId("action-panel")).toBeVisible();

    // ---- Stories page lists all four; Continue resumes; delete removes them ----
    await page.goto("/home");
    await page.getByRole("link", { name: "Continue", exact: true }).click();
    await expect(page).toHaveURL(/\/play\//);
    await page.goto("/stories");
    await expect(page.getByTestId("story-card")).toHaveCount(4);
    for (const remaining of [3, 2, 1, 0]) {
      await page.getByTestId("story-card").first().getByRole("button", { name: "Delete" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
      await expect(page.getByTestId("story-card")).toHaveCount(remaining);
    }
    await page.goto(playUrl);
    await expect(page.getByText("This path leads nowhere")).toBeVisible();

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a draft scenario explains why it can't start", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Mio");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Unfinished");
    await page.getByLabel("Story premise").fill("Something.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/scenarios\/new\?draft=[0-9a-f-]{36}/);
    await page.goto(page.url().replace(/\/new\?draft=([0-9a-f-]{36}).*$/, "/$1"));
    await expect(page.getByTestId("start-blocked")).toContainText("Mark this scenario ready");
    await expect(page.getByRole("button", { name: "Start story" })).toHaveCount(0);
  });
});
