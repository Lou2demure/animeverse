import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);

async function enterDemo(page: Page, name = "Aoi") {
  await page.goto("/login");
  await page.getByLabel("What should the characters call you?").fill(name);
  await page.getByRole("button", { name: "Enter demo" }).click();
  await expect(page).toHaveURL(/\/home$/);
}

test.describe("Phase 2 authoring (demo mode)", () => {
  test.skip(({ isMobile }) => isMobile, "Covered on desktop; mobile layout is checked in foundation tests");

  test("create character → upload reference → build scenario → duplicate and delete", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enterDemo(page);

    // ---- Character creator ----
    await page.goto("/characters");
    await page.getByRole("link", { name: "New character" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Hikari Tsukishiro");
    await page.getByLabel("One-line hook").fill("The perfect council president, with a secret");
    await page.getByLabel("Occupation or role").fill("Student council president");
    await page.getByLabel("Appearance").fill("Long silver hair, violet eyes, immaculate uniform.");
    await page.getByRole("tab", { name: "Personality" }).click();
    await page.getByRole("button", { name: "+ proud" }).click();
    const secrets = page.getByLabel("Secrets");
    await secrets.fill("Writes anonymous letters to herself");
    await secrets.press("Enter");
    await page.getByRole("tab", { name: "Behaviour" }).click();
    await page.getByLabel("How they speak").fill("Formal and precise.");
    await page.getByRole("tab", { name: "Relationship" }).click();
    await page.getByLabel("Starting relationship").selectOption("rivals");
    await page.getByRole("button", { name: "Create character" }).click();

    // lands on references tab of the new character
    await expect(page).toHaveURL(/\/characters\/[0-9a-f-]{36}\/edit\?tab=references/);
    await expect(page.getByRole("heading", { name: "Reference images" })).toBeVisible();

    // invalid file is rejected with a clear message
    await page.getByLabel("Upload reference images").setInputFiles(fixture("not-an-image.png"));
    await expect(page.getByText(/Only PNG, JPEG, WebP and GIF images are supported/)).toBeVisible();

    // real image uploads and becomes primary
    await page.getByLabel("Upload reference images").setInputFiles(fixture("hikari.png"));
    await expect(page.getByText("hikari.png uploaded")).toBeVisible();
    const card = page.getByTestId("reference-image").first();
    await expect(card.getByText("Primary")).toBeVisible();
    await card.getByLabel("Image category").selectOption("outfit");
    await card.getByLabel("Image description").fill("Winter uniform with scarf");
    await card.getByLabel("Image label").click(); // blur → saves description
    await expect(card.getByText("Saved")).toBeVisible();

    // demo analysis fills a suggestion, never the appearance text
    await card.getByRole("button", { name: "Analyse" }).click();
    await expect(card.getByText(/Demo analysis/).first()).toBeVisible();
    await card.getByRole("button", { name: "Use as visual consistency notes" }).click();
    await expect(page.getByLabel("Summary")).toHaveValue(/Demo analysis/);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

    // profile preview
    await page.getByRole("link", { name: "View profile" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Hikari Tsukishiro" })).toBeVisible();
    await expect(page.getByText("1 secret hidden from the player")).toBeVisible();
    await page.goto("/characters");
    await page.getByLabel("Search characters").fill("council");
    await expect(page.getByTestId("character-card")).toHaveCount(1);

    // a second character for the cast
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Ren Aizawa");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);

    // ---- Scenario builder ----
    await page.goto("/scenarios/new");
    await page.getByLabel("Title").fill("Secrets of Seiran Academy");
    await page.getByLabel("Story premise").fill(
      "I am a transfer student at an elite academy. The council president has a secret. We're assigned a project together.",
    );
    await page.getByRole("button", { name: "Romance", exact: true }).click();
    await page.getByRole("button", { name: "Mystery", exact: true }).click();
    // autosave creates the draft and updates the URL
    await expect(page.getByText("Draft saved")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/scenarios\/[0-9a-f-]{36}\/edit\?step=premise&saved=1$/);

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("textbox", { name: "Setting" }).fill("A misty island boarding school, present day.");
    await page.getByRole("button", { name: "Add fact" }).click();
    await page.getByLabel("Fact title").fill("The rooftop");
    await page.getByLabel("Fact details").fill("Locked after 5 pm.");

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Play as myself/ }).click();
    await expect(page.getByLabel("Display name")).toHaveValue("Aoi");

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: /Hikari Tsukishiro/ }).click();
    await page.getByRole("button", { name: /Ren Aizawa/ }).click();
    await expect(page.getByTestId("cast-member")).toHaveCount(2);
    // default relationship carried over from the character
    await expect(page.getByLabel("Hikari Tsukishiro relationship to protagonist")).toHaveValue("rivals");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByLabel("Relationship label").fill("a childhood friend");

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Opening situation").fill("First morning; we're paired in front of the class.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Secrets of Seiran Academy" })).toBeVisible();
    await expect(page.getByText("Hikari Tsukishiro sees Ren Aizawa as a childhood friend")).toBeVisible();
    await expect(page.getByText("The rooftop")).toBeVisible();

    // duplicate → becomes a draft copy
    await page.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/scenarios\/[0-9a-f-]{36}\/edit$/);
    await expect(page.getByLabel("Title")).toHaveValue("Secrets of Seiran Academy (copy)");
    await page.goto("/scenarios");
    await expect(page.getByRole("heading", { name: "Ready to play" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();

    // delete the copy
    await page.getByTestId("scenario-card").filter({ hasText: "(copy)" }).click();
    await expect(page).toHaveURL(/\/edit$/);
    await page.goto(page.url().replace(/\/edit$/, ""));
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/scenarios$/);
    await expect(page.getByTestId("scenario-card")).toHaveCount(1);

    // deleting a character removes them from the cast
    await page.goto("/characters");
    await page.getByTestId("character-card").filter({ hasText: "Ren Aizawa" }).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/characters$/);
    await page.goto("/scenarios");
    await page.getByTestId("scenario-card").click();
    await expect(page.getByText("Hikari Tsukishiro sees Ren Aizawa")).toHaveCount(0);

    // duplicate character copies images
    await page.goto("/characters");
    await page.getByTestId("character-card").first().click();
    await page.getByRole("button", { name: "Duplicate" }).click();
    await expect(page).toHaveURL(/\/characters\/[0-9a-f-]{36}\/edit$/);
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Hikari Tsukishiro (copy)");
    await page.getByRole("tab", { name: "References" }).click();
    await expect(page.getByTestId("reference-image")).toHaveCount(1);

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("validation: a ready scenario needs a protagonist and cast", async ({ page }) => {
    await enterDemo(page, "Kai");
    await page.goto("/scenarios/new");
    await page.getByRole("button", { name: /^advanced$/i }).click();
    await page.getByLabel("Title").fill("Empty");
    await page.getByLabel("Story premise").fill("Something happens.");
    await page.getByLabel(/Mark as ready/).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/Set up a protagonist before marking it ready/).first()).toBeVisible();
  });

  test("other users' content is not reachable", async ({ page, browser }) => {
    await enterDemo(page, "Owner");
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Private Person");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    const url = page.url().replace(/\/edit\?tab=references$/, "");

    const other = await browser.newContext();
    const p2 = await other.newPage();
    await enterDemo(p2, "Intruder");
    await p2.goto(url);
    await expect(p2.getByText("This path leads nowhere")).toBeVisible();
    await expect(p2.getByText("Private Person")).toHaveCount(0);
    await p2.goto(`${url}/edit`);
    await expect(p2.getByText("This path leads nowhere")).toBeVisible();
    await other.close();
  });
});
