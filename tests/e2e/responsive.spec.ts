import { expect, test, type Page } from "@playwright/test";

/** Fails if the page scrolls sideways (the classic phone layout bug). */
async function expectNoSideScroll(page: Page, where: string) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(scroll, `${where} scrolls sideways (${scroll}px > ${width}px)`).toBeLessThanOrEqual(width + 1);
}

test.describe("Phone layout", () => {
  test.skip(({ isMobile }) => !isMobile, "Phone-only checks");

  test("every main page fits the screen, and a story plays on a phone", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Sora");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    for (const path of ["/home", "/characters", "/characters/new", "/scenarios", "/scenarios/new", "/stories", "/assets", "/explore", "/settings"]) {
      await page.goto(path);
      await expect(page.locator("main").first()).toBeVisible();
      await expectNoSideScroll(page, path);
    }

    // A minimal ready scenario
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Mio");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Rainy Station");
    await page.getByLabel("Story premise").fill("Two strangers wait out a storm.");
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Mio/ }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expectNoSideScroll(page, "scenario page");

    await page.getByRole("button", { name: "Start story" }).click();
    await expect(page).toHaveURL(/\/play\//, { timeout: 15_000 });
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "1");
    await expectNoSideScroll(page, "play screen");
    // The title gets its own line on a phone instead of being squeezed by the toolbar
    expect((await page.getByRole("heading", { level: 1 }).boundingBox())!.width).toBeGreaterThan(120);
    if (process.env.SHOT) await page.screenshot({ path: "/tmp/play-phone.png" });
    await page.getByRole("button", { name: "Skip to choices" }).click();
    const panel = page.getByTestId("action-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toBeInViewport({ ratio: 0.3 });
    await page.getByTestId("choice").first().tap();
    await expect(page.getByTestId("play-screen")).toHaveAttribute("data-turn", "2", { timeout: 15_000 });
    // Panels open full-width and close
    for (const name of ["Saves", "Backlog", "Story notes"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoSideScroll(page, `${name} panel`);
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
});
