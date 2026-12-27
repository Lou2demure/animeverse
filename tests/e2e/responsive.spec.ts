import { expect, test, type Page } from "@playwright/test";
import { addBlock, createCharacter, createScenario, enterDemo, readStory, waitSaved, writeStory } from "./helpers";

/** Fails if the page scrolls sideways (the classic phone layout bug). */
async function expectNoSideScroll(page: Page, where: string) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(scroll, `${where} scrolls sideways (${scroll}px > ${width}px)`).toBeLessThanOrEqual(width + 1);
}

test.describe("Phone layout", () => {
  test.skip(({ isMobile }) => !isMobile, "Phone-only checks");

  test("every main page fits the screen, and a story can be written and played on a phone", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await enterDemo(page, "Sora");

    for (const path of ["/home", "/characters", "/characters/new", "/scenarios", "/scenarios/new", "/stories", "/assets", "/explore", "/settings"]) {
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      await expectNoSideScroll(page, path);
    }

    await createCharacter(page, "Mio", true);
    await createScenario(page, "Rainy Station", ["Mio"]);
    await expectNoSideScroll(page, "scenario page");

    // ---- Write on the phone ----
    const id = await writeStory(page);
    await expectNoSideScroll(page, "empty editor");
    await addBlock(page, "Scene narration", "The last train has gone.");
    const mio = await addBlock(page, "Character dialogue", "Then we wait.", "Mio");
    await addBlock(page, "Player dialogue", "Together?");
    await mio.locator("textarea").tap();
    await mio.getByTestId("image-strip").getByRole("radio").nth(2).tap();
    await mio.getByRole("button", { name: "Arrange the scene" }).tap();
    await expect(mio.getByRole("img", { name: "Mio" })).toBeVisible();
    await expectNoSideScroll(page, "editor with an open block");
    await page.getByRole("button", { name: "Move block 3 up" }).tap();
    await expect(page.getByTestId("block").nth(1).locator("textarea")).toHaveValue("Together?");
    await page.getByRole("button", { name: "Move block 2 down" }).tap();
    await page.getByRole("button", { name: "Add scene", exact: true }).tap();
    await addBlock(page, "Scene narration", "Morning came.");
    await expectNoSideScroll(page, "editor with two scenes");
    await waitSaved(page);
    await page.getByRole("button", { name: "Preview scene" }).tap();
    await expect(page.getByTestId("script-player")).toHaveAttribute("data-mode", "preview");
    await expectNoSideScroll(page, "preview");
    await page.getByRole("button", { name: "Back to editor" }).tap();

    // ---- Play on the phone ----
    await page.goto(`/play/${id}?from=start`);
    await expectNoSideScroll(page, "play screen");
    // The title gets its own line on a phone instead of being squeezed by the toolbar
    expect((await page.getByRole("heading", { level: 1 }).boundingBox())!.width).toBeGreaterThan(120);
    await expect(page.getByTestId("dialogue")).toBeInViewport({ ratio: 0.9 });
    await page.getByRole("button", { name: "Backlog", exact: true }).tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSideScroll(page, "Backlog panel");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
    expect((await readStory(page)).map((l) => l.text)).toEqual(["The last train has gone.", "Then we wait.", "Together?", "Morning came."]);
    await expect(page.getByTestId("story-end")).toBeInViewport({ ratio: 0.5 });
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
