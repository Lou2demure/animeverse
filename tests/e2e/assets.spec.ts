import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

async function chooseFile(page: Page, trigger: Locator, file: string) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(fixture(file));
}

/** Every <img> on the page has loaded (no broken images). */
async function expectNoBrokenImages(page: Page) {
  await page.waitForLoadState("networkidle");
  const broken = await page.evaluate(() =>
    Array.from(document.images)
      .filter((i) => i.complete && i.naturalWidth === 0)
      .map((i) => i.src),
  );
  expect(broken).toEqual([]);
}

test.describe("User-uploaded visual assets (demo mode)", () => {
  test.skip(({ isMobile }) => isMobile, "Covered on desktop");

  test("upload art, attach it to a scenario, preview fallbacks, replace and delete", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Mika");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);

    // ---- a character with a main portrait and one expression ----
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await chooseFile(page, page.getByRole("button", { name: "Upload Main portrait" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(1);
    await chooseFile(page, page.getByRole("button", { name: "Upload angry" }), "hikari.png");
    await expect(page.getByTestId("art-tile")).toHaveCount(2);

    // custom expression slot
    await page.getByRole("button", { name: "Custom expression" }).click();
    await page.getByLabel("Name the custom expression").fill("Smug Grin");
    await chooseFile(page, page.getByRole("button", { name: "Choose image" }), "hikari.png");
    await expect(page.getByTestId("art-tile").filter({ hasText: "smug grin" })).toBeVisible();

    // ---- backgrounds ----
    await page.goto("/assets?tab=backgrounds");
    await expect(page.getByRole("heading", { level: 1, name: "Assets" })).toBeVisible();
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "rooftop.png");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(1);
    await page.getByTestId("background-card").click();
    let dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("School rooftop");
    await dialog.getByLabel("Time of day").selectOption("evening");
    await dialog.getByRole("button", { name: "Save details" }).click();
    await expect(dialog.getByText("Saved")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.getByTestId("background-card")).toContainText("School rooftop");

    // ---- illustrations ----
    await page.getByRole("tab", { name: /Illustrations/ }).click();
    await chooseFile(page, page.getByRole("button", { name: "Upload illustrations" }), "confession.jpg");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("illustration-card")).toHaveCount(1);
    await page.getByTestId("illustration-card").click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Confession");
    await dialog.getByRole("button", { name: "Hikari" }).click();
    await dialog.getByRole("button", { name: "Save details" }).click();
    await expect(dialog.getByText("Saved")).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();

    // character art is managed from the asset page too
    await page.getByRole("tab", { name: /Character art/ }).click();
    await expect(page.getByTestId("art-tile")).toHaveCount(3);
    await expect(page.getByLabel("Storage used")).toContainText("5 files");
    await expectNoBrokenImages(page);

    // ---- scenario visuals ----
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Rooftop Promise");
    await page.getByLabel("Story premise").fill("A promise made on the school rooftop.");
    await page.getByRole("button", { name: /Cast/ }).click();
    await page.getByRole("button", { name: /Hikari/ }).click();
    await page.getByRole("button", { name: /Visuals/ }).click();

    await page.getByRole("button", { name: "Add location" }).click();
    await page.getByLabel("Location name").fill("Rooftop");
    await page.getByLabel("Background", { exact: true }).selectOption({ label: "School rooftop" });
    await page.getByRole("button", { name: "Link an illustration" }).click();
    await page.getByLabel("Which moment is it for?").fill("Hikari confesses on the rooftop");

    // stage preview resolves uploaded art with fallbacks
    const stage = page.getByTestId("visual-stage");
    await expect(stage.getByRole("img", { name: "School rooftop" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Hikari" }).check();
    await page.getByLabel("Hikari expression").selectOption("angry");
    await expect(page.getByTestId("match-note")).toHaveText("exact match");
    await page.getByLabel("Hikari expression").selectOption("happy");
    await expect(page.getByTestId("match-note")).toHaveText("closest match"); // smug grin is in the happy family
    await page.getByLabel("Hikari expression").selectOption("sad");
    await expect(page.getByTestId("match-note")).toHaveText("using neutral");
    await expect(stage.getByTestId("stage-character")).toHaveAttribute("data-match", "neutral");
    await page.getByLabel("Show illustration").selectOption({ label: "Confession" });
    await expect(stage.getByRole("img", { name: "Confession" })).toBeVisible();
    await expectNoBrokenImages(page);

    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/scenarios\/new\?draft=[0-9a-f-]{36}&step=visuals$/);
    const scenarioUrl = page.url().replace(/\/new\?draft=([0-9a-f-]{36}).*$/, "/$1");

    // reload keeps the visuals
    await page.reload();
    await expect(page.getByLabel("Location name")).toHaveValue("Rooftop");
    await expect(page.getByLabel("Which moment is it for?")).toHaveValue("Hikari confesses on the rooftop");

    await page.goto(scenarioUrl);
    await expect(page.getByRole("heading", { name: "Locations" })).toBeVisible();
    await expect(page.getByText("1 cinematic illustration planned for this scenario")).toBeVisible();

    // ---- usage, replace, delete ----
    await page.goto("/assets?tab=backgrounds");
    await page.getByTestId("background-card").click();
    dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("link", { name: "Rooftop Promise · Rooftop" })).toBeVisible();
    await chooseFile(page, dialog.getByRole("button", { name: "Replace file" }), "confession.jpg");
    await expect(dialog.getByText("Image replaced")).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete this background?" }).or(page.locator("dialog[open]").last());
    await expect(confirm.getByText(/Those locations fall back to another background/)).toBeVisible();
    await confirm.getByRole("button", { name: "Delete" }).last().click();
    await expect(page.getByTestId("background-card")).toHaveCount(0);

    // the location survives, without a background; stage falls back to the built-in sky
    await page.goto(`${scenarioUrl}/edit?step=visuals`);
    await expect(page.getByLabel("Location name")).toHaveValue("Rooftop");
    await expect(page.getByLabel("Background", { exact: true })).toHaveValue("");
    await expect(page.getByText("built-in sky", { exact: true })).toBeVisible();

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("uploads are checked: wrong type, and other users can't read files", async ({ page, browser }) => {
    await page.goto("/login");
    await page.getByLabel("What should the characters call you?").fill("Owner");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goto("/assets?tab=backgrounds");
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "not-an-image.png");
    await expect(page.getByText(/Only PNG, JPEG, WebP and GIF images are supported/)).toBeVisible();
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "rooftop.png");
    await page.getByRole("button", { name: "Import image" }).click();
    const src = await page.getByTestId("background-card").getByRole("img").getAttribute("src");
    expect(src).toMatch(/^\/api\/files\/scene-assets\/.+\.thumb\.webp$/);
    const own = await page.request.get(src!);
    expect(own.status()).toBe(200);
    expect(own.headers()["cache-control"]).toContain("immutable");

    const other = await browser.newContext();
    const p2 = await other.newPage();
    await p2.goto("/login");
    await p2.getByLabel("What should the characters call you?").fill("Intruder");
    await p2.getByRole("button", { name: "Enter demo" }).click();
    await expect(p2).toHaveURL(/\/home$/);
    expect((await p2.request.get(src!)).status()).toBe(404);
    const forged = await p2.request.post("/api/assets/upload", {
      multipart: { target: "character", characterId: "00000000-0000-4000-8000-000000000000", file: { name: "x.png", mimeType: "image/png", buffer: Buffer.from("x") } },
    });
    expect(forged.status()).toBe(404);
    await other.close();
  });
});
