import { expect, test, type Page } from "@playwright/test";

/**
 * Generate once, replay forever. Plays an AI story (demo storyteller) to an
 * ending, then replays the saved recording twice and checks, on the AI usage
 * page, that the replays made no AI calls at all.
 */

async function usageText(page: Page) {
  await page.goto("/settings");
  const panel = page.getByTestId("ai-usage");
  await expect(panel).toBeVisible();
  return (await panel.innerText()).trim();
}

async function skipToEnd(page: Page) {
  const skip = page.getByRole("button", { name: "Skip to choices" });
  if (await skip.isEnabled()) await skip.click();
}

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

test.describe("Replay Mode: saved playthroughs without AI", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("play to an ending → replay it twice with no AI calls → continue where you left off", async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Mio");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);

    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Replay Mornings");
    await page.getByLabel("Story premise").fill("A story worth keeping.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Opening situation").fill("Hikari waits at the gate.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();

    // ---- AI playthrough ----
    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\/[0-9a-f-]{36}$/, { timeout: 15_000 });
    const playUrl = page.url();
    await expect(page.getByTestId("mode-indicator")).toHaveText(/AI playthrough/);
    for (const next of [2, 3]) {
      await skipToEnd(page);
      await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
      await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(next), { timeout: 15_000 });
    }

    // ---- Convert current playthrough to script (mid-story) ----
    await page.getByRole("button", { name: "Convert current playthrough to script" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save as script" }).click();
    await expect(page.getByTestId("converted-notice")).toContainText("Saved as a script");
    // The AI story carries on.
    for (const next of [4, 5, 6, 7]) {
      await skipToEnd(page);
      await page.getByRole("button", { name: "Stay quiet and let the scene continue" }).click();
      await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", String(next), { timeout: 15_000 });
    }
    await skipToEnd(page);
    await page.getByPlaceholder("Or write what you say or do…").fill("Goodbye, Hikari.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "8", { timeout: 15_000 });
    await skipToEnd(page);
    await expect(page.getByTestId("ending-card")).toBeVisible();

    const usageAfterPlay = await usageText(page);
    expect(usageAfterPlay).toMatch(/\d/);

    // ---- Library ----
    await page.goto("/stories");
    const cards = page.getByTestId("recording-card");
    await expect(cards).toHaveCount(2);
    const completed = cards.filter({ has: page.getByTestId("recording-ending") });
    await expect(completed).toHaveCount(1);
    await expect(completed).toContainText("Replay Mornings");
    await expect(completed).toContainText("Hikari");
    await expect(completed).toContainText("Completed");
    await expect(completed.getByTestId("replay-availability")).toHaveText(/Replay ready/);
    await expect(completed.getByRole("button", { name: "New AI playthrough" })).toBeVisible();
    await expect(cards.filter({ hasText: "Saved at scene 3" })).toHaveCount(1);

    // ---- Replay twice, to the ending ----
    await completed.getByRole("link", { name: "Replay" }).click();
    await expect(page).toHaveURL(/\/replay\/[0-9a-f-]{36}\?from=start$/);
    const replayUrl = page.url().replace(/\?.*$/, "");
    await expect(page.getByTestId("mode-indicator")).toHaveText(/Replay · no AI/);
    await expect(page.getByTestId("action-panel")).toHaveCount(0);
    await expect(page.getByTestId("choice")).toHaveCount(0);
    const first = await readReplay(page);
    expect(first[0]).toContain("Hikari waits at the gate.");
    expect(first).toContain("Goodbye, Hikari.");
    expect(first.at(-1)).toBe("And so, this story comes to its end.");
    await expect(page.getByTestId("replay-end")).toContainText("Hikari:");

    await page.getByRole("button", { name: "Replay again" }).click();
    await expect(page.getByTestId("replay-end")).toBeHidden();
    const second = await readReplay(page);
    expect(second).toEqual(first);

    // ---- Leave halfway, come back with Continue ----
    await page.goto(`${replayUrl}?from=start`);
    for (let i = 0; i < 12; i++) await page.keyboard.press("Space");
    const status = await page.getByTestId("replay-status").innerText();
    const shown = await page.getByTestId("dialogue-text").getAttribute("data-text");
    await page.waitForTimeout(1500); // the place is saved shortly after each move
    await page.goto("/stories");
    await completed.getByRole("link", { name: "Continue" }).click();
    await expect(page.getByTestId("replay-status")).toHaveText(status);
    await expect(page.getByTestId("dialogue-text")).toHaveAttribute("data-text", shown!);

    // ---- No AI was used by any of it ----
    expect(await usageText(page)).toBe(usageAfterPlay);

    // The original AI story is still there and still ended.
    await page.goto(playUrl);
    await expect(page.getByTestId("mode-indicator")).toHaveText(/AI playthrough/);
    expect(errors).toEqual([]);
  });
});
