import { expect, test, type Page } from "@playwright/test";
import { enterDemo, readStory, seedEarlierStories, waitSaved } from "./helpers";

/**
 * Stories from the AI storyteller this app used to have: still listed, still
 * readable from start to finish, and copyable to the script editor.
 */

/** A saved replay in the fixture, from before the feature was removed. */
const SAVED_REPLAY = "481271d0-5b83-426c-9544-7a40e51d7fea";

/** Reads an earlier story to its end with Space, collecting every line shown. */
async function readEarlier(page: Page) {
  const lines: string[] = [];
  const end = page.getByTestId("legacy-end");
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

  test("are kept: read them again and again, copy one to the editor; saved replays are gone", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enterDemo(page, "Aoi");
    await seedEarlierStories(page);

    await page.goto("/stories");
    const cards = page.getByTestId("legacy-stories").getByTestId("story-card");
    await expect(cards).toHaveCount(3);
    await expect(page.getByTestId("ending-badge")).toHaveCount(1);

    // ---- Read-only, from start to end ----
    const old = cards.filter({ hasText: "before recordings" });
    await old.getByRole("link", { name: "Read" }).click();
    await expect(page.getByTestId("dialogue-text")).toBeVisible();
    await expect(page.getByTestId("action-panel")).toHaveCount(0);
    await expect(page.getByTestId("choice")).toHaveCount(0);
    const first = await readEarlier(page);
    expect(first.length).toBeGreaterThan(5);

    // ---- And again from the beginning, as often as you like ----
    await page.getByRole("button", { name: "Read again" }).click();
    await expect(page.getByTestId("legacy-end")).toBeHidden();
    expect(await readEarlier(page)).toEqual(first);

    // ---- A finished story still reaches its ending ----
    await page.goto("/stories");
    await cards.filter({ has: page.getByTestId("ending-badge") }).getByRole("link", { name: "Read" }).click();
    await readEarlier(page);
    await expect(page.getByTestId("legacy-end")).toContainText("Ren: Unwritten");

    // ---- Saved replays are gone: no section, no controls, no page ----
    await page.goto("/stories");
    await expect(cards).toHaveCount(3);
    await expect(page.getByText(/replay|completed playthroughs/i)).toHaveCount(0);
    expect((await page.goto(`/replay/${SAVED_REPLAY}`))!.status()).toBe(404);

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

    expect(errors).toEqual([]);
  });
});
