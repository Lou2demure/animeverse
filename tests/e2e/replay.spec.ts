import { expect, test, type Page } from "@playwright/test";
import { enterDemo, readStory, seedEarlierStories, waitSaved } from "./helpers";

/**
 * Stories from the AI storyteller this app used to have: still listed, still
 * readable from start to finish, and copyable to the script editor.
 */

/** Reads a replay to its end with Space, collecting every line shown. */
async function readReplay(page: Page) {
  const lines: string[] = [];
  const end = page.getByTestId("replay-end");
  for (let i = 0; i < 400 && !(await end.isVisible()); i++) {
    const text = page.getByTestId("dialogue-text");
    if (await text.isVisible()) {
      const t = (await text.getAttribute("data-text")) ?? "";
      if (lines.at(-1) !== t) lines.push(t);
    }
    await page.keyboard.press("Space");
  }
  await expect(end).toBeVisible();
  return lines;
}

test.describe("Earlier AI stories", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("are kept: read them, replay a recording, copy one to the editor", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enterDemo(page, "Aoi");
    await seedEarlierStories(page);

    await page.goto("/stories");
    const cards = page.getByTestId("legacy-stories").getByTestId("story-card");
    await expect(cards).toHaveCount(3);
    await expect(page.getByTestId("ending-badge")).toHaveCount(1);

    // ---- A story from before recordings existed, read-only from start to end ----
    const old = cards.filter({ hasText: "before recordings" });
    await old.getByRole("link", { name: "Read" }).click();
    await expect(page.getByTestId("dialogue-text")).toBeVisible();
    await expect(page.getByTestId("action-panel")).toHaveCount(0);
    await expect(page.getByTestId("choice")).toHaveCount(0);
    const first = await readReplay(page);
    expect(first.length).toBeGreaterThan(5);

    // ---- The finished recording replays the same twice, and remembers the place ----
    await page.goto("/stories");
    const rec = page.getByTestId("recording-card");
    await expect(rec).toHaveCount(1);
    await expect(rec).toContainText("Hikari");
    await rec.getByRole("link", { name: "Replay" }).click();
    await expect(page).toHaveURL(/\/replay\/[0-9a-f-]{36}\?from=start$/);
    const replayUrl = page.url().replace(/\?.*$/, "");
    const once = await readReplay(page);
    await expect(page.getByTestId("replay-end")).toContainText("Ren: Unwritten");
    await page.getByRole("button", { name: "Replay again" }).click();
    await expect(page.getByTestId("replay-end")).toBeHidden();
    expect(await readReplay(page)).toEqual(once);
    await page.goto(`${replayUrl}?from=start`);
    for (let i = 0; i < 12; i++) await page.keyboard.press("Space");
    const shown = await page.getByTestId("dialogue-text").getAttribute("data-text");
    await page.waitForTimeout(1_500); // the place is saved shortly after each move
    await page.goto("/stories");
    await rec.getByRole("link", { name: "Continue" }).click();
    await expect(page.getByTestId("dialogue-text")).toHaveAttribute("data-text", shown!);

    // ---- Copy to the editor: the same words, now editable; the original stays ----
    await page.goto("/stories");
    await old.getByRole("button", { name: "Copy to editor" }).click();
    await expect(page).toHaveURL(/\/stories\/[0-9a-f-]{36}\/edit$/, { timeout: 15_000 });
    await expect(page.getByLabel("Story title")).toHaveValue("Seiran (before recordings)");
    const block = page.getByTestId("block").first().locator("textarea");
    await expect(block).not.toHaveValue("");
    await block.fill("I rewrote the beginning.");
    await waitSaved(page);
    await page.goto(page.url().replace(/\/stories\/([0-9a-f-]+)\/edit$/, "/play/$1"));
    const played = (await readStory(page)).map((l) => l.text);
    expect(played[0]).toBe("I rewrote the beginning.");
    expect(played.slice(1).join(" ")).toContain(first.at(-1)!);
    await page.goto("/stories");
    await expect(cards).toHaveCount(3);

    // ---- Nothing used AI ----
    await page.goto("/settings");
    await expect(page.getByTestId("ai-usage")).toContainText("No AI calls yet this month.");
    expect(errors).toEqual([]);
  });
});
