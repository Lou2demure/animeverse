import { expect, test, type Page } from "@playwright/test";
import { addBlock, createCharacter, createStory, enterDemo, readStory, waitSaved } from "./helpers";

const blocks = (page: Page) =>
  page.getByTestId("block").evaluateAll((els) =>
    els.map((e) => ({
      type: e.getAttribute("data-type"),
      who: e.querySelector<HTMLSelectElement>('select[aria-label^="Who speaks"]')?.selectedOptions[0]?.text ?? null,
      text: e.querySelector("textarea")!.value,
    })),
  );
const dialog = (page: Page) => page.getByRole("dialog", { name: "Import script" });
const openImport = (page: Page) => page.getByRole("button", { name: "Import Script" }).click();
const confirm = (page: Page) => dialog(page).getByRole("button", { name: /^Import \d/ });

test.describe("Importing a script", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow; the phone check is below");

  test("a whole script becomes scenes and editable blocks, with the right speakers", async ({ page }) => {
    test.setTimeout(120_000);
    const outside: string[] = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url()) && (new URL(r.url()).hostname !== "localhost" || r.url().includes("/api/ai"))) outside.push(r.url());
    });
    await enterDemo(page, "Aoi");
    await createCharacter(page, "Kobato Hasegawa", true);
    await createCharacter(page, "Kei");
    const id = await createStory(page, "First day", ["Kobato Hasegawa"]);
    await openImport(page);
    await dialog(page).getByRole("textbox").fill(
      [
        "[Scene: School Classroom]",
        "[Character] kobato  HASEGAWA: Good morning!",
        "[Scene Narration] The classroom is unusually quiet.",
        "",
        "Nobody looks up.",
        "[Player] Did something happen?",
        "[Character] Kobayashi: You haven't heard?",
        "",
        "[Scene: School Rooftop]",
        "[Character] Kei: I wanted to talk to you.",
        "[Character] Kobayashi: Me too.",
      ].join("\n"),
    );

    // ---- The preview counts, and asks about the unknown name ----
    await expect(dialog(page).getByTestId("import-counts")).toContainText("2 scenes");
    await expect(dialog(page).getByTestId("import-counts")).toContainText("4 dialogue blocks");
    await expect(dialog(page).getByTestId("import-counts")).toContainText("1 narration block");
    await expect(dialog(page).getByTestId("import-counts")).toContainText("1 player block");
    const unknown = dialog(page).getByTestId("import-unmatched");
    await expect(unknown).toHaveCount(1);
    await expect(unknown).toContainText("Kobayashi");
    await expect(confirm(page)).toBeDisabled();

    // ---- Cancelling changes nothing ----
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByTestId("block")).toHaveCount(0);

    // ---- Again (the text is still there), and choose who it is ----
    await openImport(page);
    await expect(dialog(page).getByRole("textbox")).toHaveValue(/Kobayashi/);
    await unknown.getByRole("combobox").selectOption({ label: "Kei" });
    await confirm(page).dblclick(); // pressing twice doesn't import twice
    await expect(dialog(page)).toHaveCount(0);
    const tabs = page.getByTestId("scene-tabs");
    await expect(tabs.locator("[aria-current]")).toContainText("School Classroom");
    expect(await blocks(page)).toEqual([
      { type: "dialogue", who: "Kobato Hasegawa", text: "Good morning!" },
      { type: "narration", who: null, text: "The classroom is unusually quiet.\n\nNobody looks up." },
      { type: "player", who: null, text: "Did something happen?" },
      { type: "dialogue", who: "Kei", text: "You haven't heard?" },
    ]);
    // Someone who was not in the story yet joined it
    await expect(page.getByTestId("story-cast")).toContainText("Kei");
    await tabs.getByRole("button", { name: /School Rooftop/ }).click();
    expect((await blocks(page)).map((b) => `${b.who}: ${b.text}`)).toEqual(["Kei: I wanted to talk to you.", "Kei: Me too."]);
    await expect(tabs.getByRole("button", { name: /School/ })).toHaveCount(2);

    // ---- They are ordinary blocks: edit, reorder, duplicate, delete, choose artwork ----
    await tabs.getByRole("button", { name: /School Classroom/ }).click();
    await page.getByTestId("block").first().locator("textarea").fill("Good evening!");
    await page.getByTestId("block").first().getByTestId("image-strip").getByRole("radio").nth(2).click();
    await page.getByRole("button", { name: "Move block 1 down" }).click();
    await page.getByRole("button", { name: "Duplicate block 3" }).click();
    await page.getByRole("button", { name: "Delete block 5" }).click();
    expect((await blocks(page)).map((b) => b.text)).toEqual(["The classroom is unusually quiet.\n\nNobody looks up.", "Good evening!", "Did something happen?", "Did something happen?"]);

    // ---- Importing the same script again is noticed ----
    await openImport(page);
    await dialog(page).getByRole("textbox").fill("[Scene: School Rooftop]\n[Character] Kei: I wanted to talk to you.\n[Character] Kei: Me too.");
    await expect(dialog(page).getByTestId("import-again")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();

    // ---- Saved, reopened, played ----
    await waitSaved(page);
    await page.reload();
    expect(await blocks(page)).toHaveLength(4);
    await page.goto(`/play/${id}?from=start`);
    expect((await readStory(page)).map((l) => l.who)).toEqual(["", "Kobato Hasegawa", "You", "You", "Kei", "Kei"]);
    expect(outside).toEqual([]);
  });

  test("adds to a story that has blocks already, can be undone, and explains what it can't read", async ({ page }) => {
    await enterDemo(page, "Mio");
    await createCharacter(page, "Kei");
    await createStory(page, "Second day", ["Kei"]);
    await addBlock(page, "Scene narration", "It was here first.");
    await openImport(page);
    await dialog(page).getByRole("textbox").fill("[Narrator] Rain.\n[Charakter] Kei: Hello.\n[Character] Kei without a colon\n[Dance] What is this?");
    await expect(dialog(page).getByTestId("import-issues")).toContainText("Line 3");
    await dialog(page).getByRole("textbox").fill("[Scene Narration] Rain.\n[Character] Nobody Known: Hello.");
    await dialog(page).getByTestId("import-unmatched").getByRole("combobox").selectOption({ label: "Decide later, leave the speaker empty" });
    await confirm(page).click();
    await expect(page.getByTestId("block")).toHaveCount(3);
    expect((await blocks(page)).map((b) => b.text)).toEqual(["It was here first.", "Rain.", "Hello."]);
    await expect(page.getByTestId("block").nth(2).getByTestId("block-problem")).toContainText("Nobody Known");
    await page.getByTestId("undo").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("block")).toHaveCount(1);
  });

  test("a long script imports quickly and stays usable", async ({ page }) => {
    test.setTimeout(120_000);
    await enterDemo(page, "Yui");
    await createCharacter(page, "Kei");
    await createStory(page, "Epic", ["Kei"]);
    await openImport(page);
    const lines = Array.from({ length: 1000 }, (_, i) => (i % 3 === 0 ? `[Scene Narration] Moment ${i}.` : i % 3 === 1 ? `[Character] Kei: Line ${i}.` : `[Player] Answer ${i}.`));
    await dialog(page).getByRole("textbox").fill(`[Scene: Everything]\n${lines.join("\n")}`);
    await expect(confirm(page)).toHaveText("Import 1,000 blocks");
    await confirm(page).click();
    await expect(page.getByTestId("block")).toHaveCount(1000, { timeout: 20_000 });
    const first = page.getByTestId("block").first().locator("textarea");
    await first.click();
    const started = Date.now();
    await page.keyboard.type("Still quick. ", { delay: 0 });
    await expect(first).toHaveValue(/Still quick\. /);
    console.log(`typing 13 characters into a 1,000-block scene took ${Date.now() - started} ms`);
    expect(Date.now() - started).toBeLessThan(6_000);
    // Blocks further down are drawn in full by the time they are on screen
    const late = page.getByTestId("block").nth(700);
    await late.scrollIntoViewIfNeeded();
    await late.locator("textarea").fill("Changed far down.");
    await expect(late.locator("textarea")).toHaveValue("Changed far down.");
    await waitSaved(page);
  });
});

test("the import window fits a phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone check");
  await enterDemo(page, "Sora");
  await createCharacter(page, "Kei");
  await createStory(page, "Pocket", ["Kei"]);
  await page.getByRole("button", { name: "Import Script" }).tap();
  await dialog(page).getByRole("textbox").fill("[Character] Kei: Hello.\n[Player] Hi.");
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.querySelector("dialog[open]")!.scrollWidth, width: window.innerWidth }));
  expect(scroll).toBeLessThanOrEqual(width);
  await confirm(page).tap();
  await expect(page.getByTestId("block")).toHaveCount(2);
});
