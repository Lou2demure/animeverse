import { expect, test } from "@playwright/test";
import { addBlock, chooseFile, clickOn, createCharacter, createScenario, enterDemo, readStory, shownLine, waitSaved, writeStory } from "./helpers";

test.describe("Writing and playing a story", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop flow; phones are covered in responsive.spec.ts");

  test("write a script with characters, expressions, backgrounds and scenes → preview → reopen → play to the end, without AI", async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const outside: string[] = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url()) && (new URL(r.url()).hostname !== "localhost" || r.url().includes("/api/ai"))) outside.push(r.url());
    });

    await enterDemo(page, "Aoi");
    await createCharacter(page, "Hikari", true);
    await createCharacter(page, "Ren");
    await page.goto("/assets?tab=backgrounds");
    for (const [i, f] of ["rooftop.png", "confession.jpg"].entries()) {
      await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), f);
      await page.getByRole("button", { name: "Import image" }).click();
      await expect(page.getByTestId("background-card")).toHaveCount(i + 1);
    }
    await createScenario(page, "Seiran Mornings", ["Hikari", "Ren"], [{ name: "Rooftop", background: "rooftop" }]);

    // ---- Create a story and its settings ----
    const id = await writeStory(page);
    await page.getByLabel("Story title").fill("The first morning");
    await page.getByLabel("Description").fill("Two rivals share an umbrella.");
    await page.getByLabel("Player's name").fill("Aoi");

    // ---- The three block types ----
    const narration = await addBlock(page, "Scene narration", "The bell rings twice.");
    await expect(narration).toHaveAttribute("data-type", "narration");
    await expect(narration.getByLabel(/Who speaks/)).toHaveCount(0);
    const hikari = await addBlock(page, "Character dialogue", "You're late again.", "Hikari");
    await addBlock(page, "Player dialogue", "The train stopped. Honest.");
    await addBlock(page, "Character dialogue", "He says that every day.", "Ren");

    // ---- Expression, chosen from the uploaded images ----
    await hikari.locator("textarea").click();
    const strip = hikari.getByTestId("image-strip");
    await expect(strip.getByRole("radio")).toHaveCount(3); // default + two uploads
    await expect(strip.getByRole("radio", { name: "Default" })).toHaveAttribute("aria-checked", "true");
    await strip.getByRole("radio").nth(2).click();
    await expect(strip.getByRole("radio").nth(2)).toHaveAttribute("aria-checked", "true");
    // The side preview shows the block with the real art
    const side = page.getByTestId("side-preview");
    await expect(side).toContainText("You're late again.");
    await expect(side.getByRole("img", { name: "Hikari" })).toBeVisible();

    // ---- Change the background at a block; it stays until changed ----
    await page.getByTestId("block").nth(2).locator("textarea").click();
    await page.getByTestId("block").nth(2).getByRole("button", { name: "Change background" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^confession/i }).click();
    await expect(page.getByTestId("block").nth(2)).toContainText(/Background: confession/i);

    // ---- Duplicate, edit, delete (with undo) and reorder ----
    await page.getByRole("button", { name: "Duplicate block 1" }).click();
    await expect(page.getByTestId("block")).toHaveCount(5);
    await page.getByTestId("block").nth(1).locator("textarea").fill("Rain begins to fall.");
    await page.getByRole("button", { name: "Delete block 1" }).click();
    await expect(page.getByTestId("block")).toHaveCount(4);
    await page.getByTestId("undo").getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("block")).toHaveCount(5);
    const texts = () => page.getByTestId("block").locator("textarea").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
    expect((await texts()).slice(0, 2)).toEqual(["The bell rings twice.", "Rain begins to fall."]);
    await page.getByRole("button", { name: "Move block 2 up" }).click();
    expect((await texts()).slice(0, 2)).toEqual(["Rain begins to fall.", "The bell rings twice."]);
    // Drag and drop with the mouse: the first block goes below the second
    const handle = (await page.getByRole("button", { name: "Drag block 1 to reorder" }).boundingBox())!;
    const [from, to] = [(await page.getByTestId("block").nth(0).boundingBox())!, (await page.getByTestId("block").nth(1).boundingBox())!];
    const [x, y] = [handle.x + handle.width / 2, handle.y + 12];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 20, { steps: 5 });
    await page.mouse.move(x, y + (to.y + to.height / 2) - (from.y + from.height / 2), { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => (await texts()).slice(0, 2)).toEqual(["The bell rings twice.", "Rain begins to fall."]);

    // ---- Insert between blocks, and change a block's type ----
    await page.getByTestId("insert-row").nth(1).hover();
    await page.getByRole("button", { name: "Add a block here" }).nth(1).click();
    await page.getByTestId("insert-row").nth(1).getByRole("button", { name: "Player", exact: true }).click();
    await page.keyboard.type("Inserted here.");
    expect((await texts())[1]).toBe("Inserted here.");
    await page.getByLabel("Type of block 2").selectOption("narration");
    await expect(page.getByTestId("block").nth(1)).toHaveAttribute("data-type", "narration");

    // ---- A second scene; blocks can move between scenes ----
    await page.getByRole("button", { name: "Add scene", exact: true }).click();
    await page.getByLabel("Scene name").fill("After class");
    await page.getByTestId("scene-background").click();
    await page.getByRole("dialog").getByRole("button", { name: /^Rooftop/ }).first().click();
    await addBlock(page, "Character dialogue", "You came.", "Hikari");
    await page.getByTestId("scene-tabs").getByRole("button", { name: /Scene 1/ }).click();
    await page.getByTestId("block").nth(1).locator("textarea").click();
    await page.getByLabel("Move block 2 to another scene").selectOption({ label: "After class" });
    await expect(page.getByTestId("block")).toHaveCount(5);
    await page.getByTestId("scene-tabs").getByRole("button", { name: /After class/ }).click();
    expect(await texts()).toEqual(["You came.", "Inserted here."]);
    await waitSaved(page);

    // ---- Live preview, from a chosen block and from one scene ----
    await page.getByRole("button", { name: "Preview scene" }).click();
    const player = page.getByTestId("script-player");
    await expect(player).toHaveAttribute("data-mode", "preview");
    expect((await shownLine(page)).text).toBe("You came.");
    await expect(page.getByTestId("play-status")).toContainText("Scene 2 of 2 · After class");
    await page.getByRole("button", { name: "Back to editor" }).click();
    await expect(player).toHaveCount(0);
    await page.getByTestId("scene-tabs").getByRole("button", { name: /Scene 1/ }).click();
    await page.getByRole("button", { name: "Preview from block 3" }).click();
    expect(await shownLine(page)).toEqual({ who: "Hikari", text: "You're late again." });
    await clickOn(page);
    await page.keyboard.press("Escape");
    // Back in the editor at the block that was on screen
    await expect(page.getByTestId("side-preview")).toContainText("The train stopped. Honest.");

    // ---- Refresh and navigate away: everything is still there ----
    await page.getByTestId("block").nth(4).locator("textarea").fill("He says that every single day.");
    await page.goto("/stories"); // before the save timer ran out
    const card = page.getByTestId("script-card");
    await expect(card).toContainText("The first morning");
    await expect(card).toContainText("Seiran Mornings");
    await card.getByRole("link", { name: "Edit" }).click();
    await expect(page.getByLabel("Story title")).toHaveValue("The first morning");
    await expect.poll(async () => (await texts())[4]).toBe("He says that every single day.");
    await waitSaved(page);
    await page.reload();
    await expect(page.getByLabel("Player's name")).toHaveValue("Aoi");
    await expect(page.getByLabel("Description")).toHaveValue("Two rivals share an umbrella.");
    expect(await texts()).toEqual(["The bell rings twice.", "Rain begins to fall.", "You're late again.", "The train stopped. Honest.", "He says that every single day."]);
    await page.getByTestId("block").nth(2).locator("textarea").click();
    await expect(page.getByTestId("block").nth(2).getByTestId("image-strip").getByRole("radio").nth(2)).toHaveAttribute("aria-checked", "true");

    // ---- Play from start to end ----
    await page.goto(`/play/${id}?from=start`);
    await expect(player).toHaveAttribute("data-mode", "play");
    await expect(page.getByTestId("choice")).toHaveCount(0);
    expect(await readStory(page)).toEqual([
      { who: "", text: "The bell rings twice." },
      { who: "", text: "Rain begins to fall." },
      { who: "Hikari", text: "You're late again." },
      { who: "Aoi", text: "The train stopped. Honest." },
      { who: "Ren", text: "He says that every single day." },
      { who: "Hikari", text: "You came." },
      { who: "", text: "Inserted here." },
    ]);
    await expect(page.getByTestId("story-end")).toContainText("The first morning");
    await page.getByRole("button", { name: "Play again" }).click();
    await clickOn(page);
    await clickOn(page);

    // Two characters share the stage; the background changed at the player's line and the next scene has its own
    const stage = page.getByTestId("visual-stage");
    const backdrop = (name: RegExp) => stage.getByRole("img", { name });
    await expect(page.getByTestId("stage-character")).toHaveCount(1);
    await expect(page.getByTestId("stage-character").locator("img")).toBeVisible();
    await expect(backdrop(/^rooftop/i)).toBeVisible();
    await clickOn(page);
    await expect(backdrop(/^confession/i)).toBeVisible();
    await clickOn(page);
    await expect(page.getByTestId("stage-character")).toHaveCount(2);
    await expect(backdrop(/^confession/i)).toBeVisible();

    // ---- Come back later: the story continues where it was left ----
    await page.waitForTimeout(1_200);
    await page.goto("/stories");
    await card.getByRole("link", { name: "Continue" }).click();
    expect((await shownLine(page)).text).toBe("He says that every single day.");
    await page.getByRole("button", { name: "Backlog" }).click();
    await expect(page.getByTestId("backlog")).toContainText("Aoi: The train stopped. Honest.");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await clickOn(page);
    await expect(backdrop(/^rooftop/i)).toBeVisible();

    // ---- Duplicate and delete a story ----
    await page.goto("/stories");
    await card.getByRole("button", { name: "Duplicate story" }).click();
    await expect(card).toHaveCount(2);
    await card.filter({ hasText: "(copy)" }).getByRole("button", { name: "Delete story" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).last().click();
    await expect(card).toHaveCount(1);

    // ---- None of it used AI ----
    await page.goto("/settings");
    await expect(page.getByTestId("ai-usage")).toContainText("No AI calls yet this month.");
    expect(outside).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("saving: a lost connection is reported and retried, and another tab's work isn't overwritten", async ({ page, context }) => {
    test.setTimeout(90_000);
    await enterDemo(page, "Mio");
    await createCharacter(page, "Hikari");
    await createScenario(page, "Two Tabs", ["Hikari"]);
    const id = await writeStory(page);
    await addBlock(page, "Scene narration", "Version one.");
    await waitSaved(page);
    const other = await context.newPage();
    await other.goto(`/stories/${id}/edit`);
    await expect(other.getByTestId("block").locator("textarea")).toHaveValue("Version one.");

    // Offline: the text stays, the status says so, and it saves once the connection is back
    await context.setOffline(true);
    await page.getByTestId("block").locator("textarea").fill("Version two.");
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-state", "error", { timeout: 10_000 });
    await context.setOffline(false);
    await waitSaved(page);

    // The other tab still has version one and must not silently win
    await other.getByTestId("block").locator("textarea").fill("Version three.");
    await expect(other.getByTestId("save-status")).toHaveAttribute("data-state", "conflict", { timeout: 10_000 });
    await page.reload();
    await expect(page.getByTestId("block").locator("textarea")).toHaveValue("Version two.");
  });

  test("deleted artwork and characters don't break a story", async ({ page }) => {
    test.setTimeout(90_000);
    await enterDemo(page, "Kai");
    const hikari = await createCharacter(page, "Hikari", true);
    await createScenario(page, "Gone", ["Hikari"]);
    const id = await writeStory(page);
    await addBlock(page, "Character dialogue", "Remember me.", "Hikari");
    await waitSaved(page);
    await page.goto(`/characters/${hikari}`);
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/characters$/);
    await page.goto(`/stories/${id}/edit`);
    await expect(page.getByTestId("block-problem")).toContainText("Hikari was deleted");
    await page.goto(`/play/${id}`);
    expect(await readStory(page)).toEqual([{ who: "Hikari", text: "Remember me." }]);
  });

  test("other people can't open, edit or play a story, and an empty one explains itself", async ({ page, browser }) => {
    await enterDemo(page, "Owner");
    await createCharacter(page, "Hikari");
    await createScenario(page, "Private", ["Hikari"]);
    const id = await writeStory(page);
    await page.goto(`/play/${id}`);
    await expect(page.getByTestId("story-empty")).toContainText("Nothing to play yet");
    const ctx = await browser.newContext();
    const p2 = await ctx.newPage();
    await enterDemo(p2, "Intruder");
    for (const url of [`/play/${id}`, `/stories/${id}/edit`]) {
      await p2.goto(url);
      await expect(p2.getByText("This path leads nowhere")).toBeVisible();
    }
    await ctx.close();
  });
});
