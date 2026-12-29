import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);
async function chooseFile(page: Page, trigger: Locator, file: string) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(fixture(file));
}

test.describe("Asset packs (demo mode)", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow");

  test("build a pack, start a story with it, edit and delete it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Aoi");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await chooseFile(page, page.getByRole("button", { name: "Upload Main portrait" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(1);

    await page.goto("/assets?tab=backgrounds");
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "rooftop.png");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(1);
    await page.goto("/assets?tab=illustrations");
    await chooseFile(page, page.getByRole("button", { name: "Upload illustrations" }), "confession.jpg");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("illustration-card")).toHaveCount(1);

    // ---- Build the pack ----
    await page.goto("/assets?tab=packs");
    await expect(page.getByText("No packs yet")).toBeVisible();
    await page.getByRole("button", { name: "New pack" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Pack name").fill("School set");
    await dialog.getByLabel("Pack description").fill("Cast and scenery for school stories");
    for (const name of ["Hikari", "rooftop", "confession"]) {
      await dialog.getByTestId("pack-option").filter({ hasText: name }).click();
    }
    await expect(dialog.locator("[aria-pressed=true]")).toHaveCount(3);
    await dialog.getByRole("button", { name: "Save pack" }).click();
    const card = page.getByTestId("pack-card");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("1 character");
    await expect(card).toContainText("1 background");
    await expect(card).toContainText("1 illustration");

    // ---- Start a story with it: its characters are chosen already ----
    await card.getByRole("link", { name: "Start a story with it" }).click();
    await page.getByLabel("Title").fill("Seiran");
    await page.getByRole("button", { name: "Choose characters" }).click();
    await expect(page.getByTestId("pick-character").filter({ hasText: "Hikari" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Create story" }).click();
    await expect(page.getByTestId("story-cast")).toContainText("Hikari");
    await page.goto("/assets?tab=packs");

    // ---- Edit: remove the illustration ----
    await card.getByRole("button", { name: "Edit School set" }).click();
    await page.getByRole("dialog").getByTestId("pack-option").filter({ hasText: "confession" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save pack" }).click();
    await expect(card).toContainText("0 illustrations");

    // ---- Delete the pack: the story stays ----
    await card.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByTestId("pack-card")).toHaveCount(0);
    await page.goto("/stories");
    await expect(page.getByTestId("script-card")).toContainText("Seiran");

    expect(errors, errors.join("\n")).toEqual([]);
  });
});
