import { expect, test, type Locator, type Page } from "@playwright/test";
import { addBlock, chooseFile, clickOn, createCharacter, createOlderStory, createStory, enterDemo, waitSaved } from "./helpers";

type Rect = { x: number; y: number; w: number; h: number };

/** Where something is on its stage, in % of the stage: its centre and its size. */
async function rectOn(stage: Locator, el: Locator): Promise<Rect> {
  // Both measured in the same instant: the page may still be scrolling.
  return stage.evaluate(
    (st, it) => {
      const [s, b] = [st.getBoundingClientRect(), it!.getBoundingClientRect()];
      return { x: ((b.x + b.width / 2 - s.x) / s.width) * 100, y: ((b.y + b.height / 2 - s.y) / s.height) * 100, w: (b.width / s.width) * 100, h: (b.height / s.height) * 100 };
    },
    await el.elementHandle(),
  );
}

function near(a: Rect, b: Rect, within = 1.2) {
  for (const k of ["x", "y", "w", "h"] as const) expect(Math.abs(a[k] - b[k]), `${k}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`).toBeLessThan(within);
}

const item = (root: Locator, name: string) => root.getByTestId("arrange-item").and(root.locator(`[data-name="${name}"]`));
const inEditor = async (root: Locator, name: string) => {
  // Until an image has loaded, its shape is a guess.
  await expect.poll(() => root.locator("img").evaluateAll((els) => els.every((i) => (i as HTMLImageElement).complete))).toBe(true);
  await root.page().waitForTimeout(150);
  return rectOn(root.getByTestId("arrange-surface"), item(root, name));
};

/** Presses the mouse somewhere and drags by a share of the stage. */
async function dragBy(page: Page, stage: Locator, el: Locator, dx: number, dy: number, grab = { x: 0.5, y: 0.35 }) {
  const [s, b] = [(await stage.boundingBox())!, (await el.boundingBox())!];
  const [x, y] = [b.x + b.width * grab.x, b.y + b.height * grab.y];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (s.width * dx) / 200, y + (s.height * dy) / 200, { steps: 4 });
  await page.mouse.move(x + (s.width * dx) / 100, y + (s.height * dy) / 100, { steps: 4 });
  await page.mouse.up();
}

const inPlayer = async (page: Page, name: string, kind: "character" | "picture" = "character") => {
  const el = page.locator(`[data-testid="stage-${kind}"][data-${kind}="${name}"]`);
  await expect(el.locator("img")).toBeVisible();
  // Sprites glide to their new place between lines.
  await page.waitForTimeout(700);
  return rectOn(page.getByTestId("visual-stage"), el);
};

async function uploadIllustration(page: Page, file: string) {
  await page.goto("/assets?tab=illustrations");
  await chooseFile(page, page.getByRole("button", { name: "Upload illustrations" }), file);
  await page.getByRole("button", { name: "Import image" }).click();
  await expect(page.getByTestId("illustration-card")).toHaveCount(1);
}

test.describe("Arranging a scene by hand", () => {
  test("characters are dragged and resized on the preview, per scene, and play exactly there", async ({ page, isMobile }) => {
    test.skip(isMobile, "Mouse flow; touch is covered below");
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page, "Aoi");
    await createCharacter(page, "Hikari", true);
    await createCharacter(page, "Ren", true);
    const id = await createStory(page, "Rooftop Days", ["Hikari", "Ren"]);
    await addBlock(page, "Character dialogue", "Over here!", "Hikari");
    await addBlock(page, "Character dialogue", "Coming.", "Ren");
    const third = await addBlock(page, "Character dialogue", "Hurry up.", "Hikari");
    const side = page.getByTestId("side-preview");
    const surface = side.getByTestId("arrange-surface");
    await expect(item(side, "Hikari")).toBeVisible();

    // ---- Drag: one character moves, the other stays ----
    const [hikari, ren] = [await inEditor(side, "Hikari"), await inEditor(side, "Ren")];
    await dragBy(page, surface, item(side, "Hikari"), -15, 12);
    await expect(side.getByTestId("arrange-toolbar")).toContainText("Hikari");
    near(await inEditor(side, "Hikari"), { ...hikari, x: hikari.x - 15, y: hikari.y + 12 });
    near(await inEditor(side, "Ren"), ren);

    // ---- Resize from a corner: bigger, same shape, opposite corner fixed ----
    const before = await inEditor(side, "Hikari");
    await dragBy(page, surface, side.getByTestId("resize-top-right"), -6, 20, { x: 0.5, y: 0.5 });
    const smaller = await inEditor(side, "Hikari");
    expect(smaller.h).toBeLessThan(before.h - 8);
    expect(smaller.w / smaller.h).toBeCloseTo(before.w / before.h, 1);
    expect(smaller.x - smaller.w / 2).toBeCloseTo(before.x - before.w / 2, 0);
    expect(smaller.y + smaller.h / 2).toBeCloseTo(before.y + before.h / 2, 0);
    near(await inEditor(side, "Ren"), ren);

    // ---- Precise steps with the keyboard ----
    await item(side, "Hikari").press("ArrowRight");
    await item(side, "Hikari").press("Shift+ArrowUp");
    const placed = await inEditor(side, "Hikari");
    near(placed, { ...smaller, x: smaller.x + 0.5, y: smaller.y - 5 }, 0.4);

    // ---- Another expression: same place, same size ----
    await third.getByTestId("image-strip").getByRole("radio").nth(2).click();
    near(await inEditor(side, "Hikari"), placed, 0.4);

    // ---- A second scene has its own arrangement ----
    await page.getByRole("button", { name: "Add scene", exact: true }).click();
    await addBlock(page, "Character dialogue", "New day.", "Hikari");
    await expect(side.getByTestId("dialogue-box")).toContainText("New day.");
    const fresh = await inEditor(side, "Hikari");
    expect(Math.abs(fresh.h - placed.h)).toBeGreaterThan(5);
    await dragBy(page, surface, item(side, "Hikari"), 30, 0);
    const second = await inEditor(side, "Hikari");
    near(second, { ...fresh, x: fresh.x + 30 });

    // ---- Reopen: everything is where it was left ----
    await waitSaved(page);
    await page.reload();
    await page.getByTestId("block").first().locator("textarea").click();
    await expect(item(side, "Hikari")).toBeVisible();
    near(await inEditor(side, "Hikari"), placed);
    await page.getByTestId("scene-tabs").getByRole("button", { name: /Scene 2/ }).click();
    await expect(side.getByTestId("dialogue-box")).toContainText("New day.");
    near(await inEditor(side, "Hikari"), second);

    // ---- The player shows the same places and sizes ----
    await page.goto(`/play/${id}?from=start`);
    near(await inPlayer(page, "Hikari"), placed);
    await clickOn(page);
    near(await inPlayer(page, "Hikari"), placed);
    near(await inPlayer(page, "Ren"), ren);
    await clickOn(page);
    near(await inPlayer(page, "Hikari"), placed); // the other expression
    await clickOn(page);
    near(await inPlayer(page, "Hikari"), second);

    // ---- Move during a scene, then reset, then undo the reset ----
    await page.goto(`/stories/${id}/edit`);
    await page.getByTestId("block").nth(2).locator("textarea").click();
    await side.getByRole("button", { name: "Hikari", exact: true }).click();
    await side.getByLabel("Where Hikari's place counts").selectOption({ label: "Move from block 3 on" });
    await dragBy(page, surface, item(side, "Hikari"), 40, 0);
    const moved = await inEditor(side, "Hikari");
    near(moved, { ...placed, x: placed.x + 40 });
    await page.getByTestId("block").nth(1).locator("textarea").click();
    await expect(side.getByTestId("dialogue-box")).toContainText("Coming.");
    near(await inEditor(side, "Hikari"), placed);
    await side.getByRole("button", { name: "Reset position and size" }).click();
    near(await inEditor(side, "Hikari"), hikari);
    await page.getByTestId("undo").getByRole("button", { name: "Undo" }).click();
    near(await inEditor(side, "Hikari"), placed);

    // ---- The larger view edits the same scene ----
    await side.getByRole("button", { name: "Open the full-size scene editor" }).click();
    const big = page.getByTestId("scene-editor");
    near(await inEditor(big, "Ren"), ren);
    await dragBy(page, big.getByTestId("arrange-surface"), item(big, "Ren"), 10, -10);
    await page.keyboard.press("Escape"); // deselects
    await expect(big.getByTestId("arrange-toolbar")).toHaveCount(0);
    await big.getByRole("button", { name: "Done" }).click();
    near(await inEditor(side, "Ren"), { ...ren, x: ren.x + 10, y: ren.y - 10 });
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("illustrations are placed, dragged, resized, replaced and removed on their own; backgrounds stay put", async ({ page, isMobile }) => {
    test.skip(isMobile, "Mouse flow; touch is covered below");
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page, "Mio");
    await createCharacter(page, "Hikari", true);
    await uploadIllustration(page, "confession.jpg");
    await page.goto("/assets?tab=backgrounds");
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "rooftop.png");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(1);
    const id = await createOlderStory(page, "Letters", ["Hikari"], [{ name: "Rooftop", background: "rooftop" }]);
    await addBlock(page, "Character dialogue", "Read this.", "Hikari");
    await addBlock(page, "Scene narration", "A letter.");
    const side = page.getByTestId("side-preview");
    const surface = side.getByTestId("arrange-surface");
    const hikari = await inEditor(side, "Hikari");
    // Only the character can be grabbed: the background is not an item
    await expect(side.getByTestId("arrange-item")).toHaveCount(1);

    await side.getByRole("button", { name: "Add from your library" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confession/i }).click();
    const art = side.getByTestId("arrange-item").nth(1);
    await expect(side.getByTestId("resize-top-left")).toBeVisible(); // selected right away
    const name = (await art.getAttribute("data-name"))!;
    await expect.poll(async () => { const r = await inEditor(side, name); return r.w / r.h; }).toBeCloseTo(1, 1); // a 16:9 picture on a 16:9 stage
    await dragBy(page, surface, art, 24, -8);
    await dragBy(page, surface, side.getByTestId("resize-bottom-left"), 10, -4, { x: 0.5, y: 0.5 });
    const placed = await inEditor(side, name);
    expect(placed.w / placed.h).toBeCloseTo(1, 1);
    expect(placed.h).toBeLessThan(48);
    near(await inEditor(side, "Hikari"), hikari);

    await waitSaved(page);
    await page.goto(`/play/${id}?from=start`);
    near(await inPlayer(page, name, "picture"), placed);
    near(await inPlayer(page, "Hikari"), hikari);
    const [stage, bg] = [(await page.getByTestId("visual-stage").boundingBox())!, (await page.getByTestId("visual-stage").getByRole("img", { name: /^rooftop/i }).boundingBox())!];
    expect(Math.abs(stage.width - bg.width)).toBeLessThan(4); // the background still fills the scene
    expect(Math.abs(stage.height - bg.height)).toBeLessThan(4);
    await clickOn(page);
    near(await inPlayer(page, name, "picture"), placed);

    // ---- Only with one block; replace; remove; undo ----
    await page.goto(`/stories/${id}/edit`);
    await page.getByTestId("block").nth(1).locator("textarea").click();
    await side.getByRole("button", { name, exact: true }).click();
    await side.getByLabel(`How long ${name} shows`).selectOption({ label: "Shows only with block 2" });
    await expect(page.getByTestId("block").nth(1)).toContainText(`On the scene: ${name}`);
    await side.getByRole("button", { name: "Replace image" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confession/i }).click();
    near(await inEditor(side, name), placed);
    await side.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(side.getByTestId("arrange-item")).toHaveCount(1);
    await page.getByTestId("undo").getByRole("button", { name: "Undo" }).click();
    await expect(side.getByTestId("arrange-item")).toHaveCount(2);
    await waitSaved(page);
    await page.goto(`/play/${id}?from=start`);
    await expect(page.getByTestId("stage-picture")).toHaveCount(0);
    await clickOn(page);
    await expect(page.getByTestId("stage-picture")).toHaveCount(1);

    // ---- A full-screen illustration still covers the scene, and can be made movable ----
    await page.goto(`/stories/${id}/edit`);
    await page.getByTestId("block").first().locator("textarea").click();
    await page.getByTestId("block").first().getByRole("button", { name: "Show illustration" }).click();
    await page.getByRole("radio", { name: /Full screen/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confession/i }).click();
    await expect(page.getByTestId("block").first()).toContainText(`Full screen: ${name}`);
    await side.getByRole("button", { name: "Make it movable" }).click();
    await expect(page.getByTestId("block").first()).toContainText(`On the scene: ${name}`);
    await expect(side.getByTestId("arrange-item")).toHaveCount(2);
  });

  test("the full-size editor: layers, duplicates, replacing and deleting, exactly as the player shows them", async ({ page, isMobile }) => {
    test.skip(isMobile, "Mouse flow; touch is covered below");
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page, "Yui");
    await createCharacter(page, "Hikari", true);
    await createCharacter(page, "Ren", true);
    await uploadIllustration(page, "confession.jpg");
    const id = await createStory(page, "Layers", ["Hikari", "Ren"]);
    await addBlock(page, "Character dialogue", "One.", "Hikari");
    await addBlock(page, "Character dialogue", "Two.", "Ren");
    await addBlock(page, "Character dialogue", "Three.", "Hikari");
    await page.getByTestId("block").nth(1).locator("textarea").click();
    await page.getByRole("button", { name: "Edit scene" }).click();
    const big = page.getByTestId("scene-editor");
    const surface = big.getByTestId("arrange-surface");
    await expect(big.getByTestId("scene-editor-block")).toHaveText("Block 2 of 3");
    const tool = (name: string) => big.getByTestId("arrange-toolbar").getByRole("button", { name });
    const pick = (name: string) => big.getByRole("button", { name, exact: true }).click();
    /** Names from back to front, as drawn. */
    const order = (root: Locator, sprite: string) =>
      root.locator(`[data-testid="${sprite}"], [data-testid="stage-picture"]`).evaluateAll((els) =>
        els
          .map((e) => ({ z: Number(getComputedStyle(e).zIndex), name: e.getAttribute("data-picture") ?? e.querySelector("img")?.alt ?? "" }))
          .sort((a, b) => a.z - b.z)
          .map((e) => e.name),
      );

    // ---- The speaker is in front until the creator decides otherwise ----
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Hikari", "Ren"]);
    await pick("Hikari");
    await expect(tool("Send backward")).toBeDisabled();
    await tool("Bring forward").click();
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Ren", "Hikari"]);
    await big.getByRole("button", { name: "Add from your library" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /confession/i }).click();
    await expect(big.getByTestId("arrange-item")).toHaveCount(3);
    const art = (await big.locator('[data-item^="picture:"]').getAttribute("data-name"))!;
    await expect(tool("Bring forward")).toBeDisabled();
    await tool("Send backward").click();
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Ren", art, "Hikari"]);

    // ---- Duplicate an illustration and a character ----
    await tool("Duplicate").click();
    await expect(big.getByTestId("arrange-item")).toHaveCount(4);
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Ren", art, art, "Hikari"]);
    await tool("Delete").click();
    await expect(big.getByTestId("arrange-item")).toHaveCount(3);
    await pick("Ren");
    const ren = await inEditor(big, "Ren");
    await tool("Duplicate").click();
    await expect(big.getByTestId("arrange-toolbar")).toContainText("Ren (copy)");
    near(await inEditor(big, "Ren (copy)"), { ...ren, x: ren.x + 8 });
    await tool("Replace image").click();
    await page.getByRole("dialog", { name: "Replace image" }).getByRole("radio").nth(2).click();
    near(await inEditor(big, "Ren (copy)"), { ...ren, x: ren.x + 8 });

    // ---- Another image for someone who isn't speaking; nobody moves ----
    await pick("Hikari");
    const hikari = await inEditor(big, "Hikari");
    const sprite = big.getByTestId("frame-sprite").getByRole("img", { name: "Hikari" });
    const src = await sprite.getAttribute("src");
    await tool("Replace image").click();
    await page.getByRole("dialog", { name: "Replace image" }).getByRole("radio").nth(2).click();
    await expect(sprite).not.toHaveAttribute("src", src!);
    near(await inEditor(big, "Hikari"), hikari);
    near(await inEditor(big, "Ren"), ren);

    // ---- The dialogue box can be put away; clicking next to things deselects ----
    await expect(big.getByTestId("dialogue-box")).toBeVisible();
    await big.getByRole("button", { name: "Hide the dialogue box while arranging" }).click();
    await expect(big.getByTestId("dialogue-box")).toHaveCount(0);
    await big.getByRole("button", { name: "Show the dialogue box" }).click();
    await surface.click({ position: { x: 5, y: 200 } });
    await expect(big.getByTestId("arrange-toolbar")).toHaveCount(0);

    // ---- The next block, and taking someone off screen while they speak ----
    await big.getByRole("button", { name: "Next block" }).click();
    await expect(big.getByTestId("dialogue-box")).toContainText("Three.");
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Ren", art, "Hikari", "Ren (copy)"]);
    await pick("Hikari");
    await tool("Take off screen from block 3 on").click();
    await expect(item(big, "Hikari")).toHaveCount(0);
    await big.getByRole("button", { name: "Bring back Hikari" }).click();
    await expect(item(big, "Hikari")).toHaveCount(1);
    await pick("Hikari");
    await tool("Take off screen from block 3 on").click();

    // ---- Playing from here goes on top, and comes back to the scene editor ----
    await big.getByRole("button", { name: "Play from here" }).click();
    await expect(page.getByTestId("script-player")).toHaveAttribute("data-mode", "preview");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("script-player")).toHaveCount(0);
    await expect(big).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(big).toHaveCount(0);

    // ---- The player: same order, same places, after a reload ----
    await waitSaved(page);
    await page.goto(`/play/${id}?from=start`);
    const stage = page.getByTestId("visual-stage");
    await clickOn(page);
    near(await inPlayer(page, "Hikari"), hikari);
    near(await inPlayer(page, "Ren"), ren);
    near(await inPlayer(page, "Ren (copy)", "picture"), { ...ren, x: ren.x + 8 });
    expect(await order(stage, "stage-character")).toEqual(["Ren", art, "Hikari", "Ren (copy)"]);
    await clickOn(page);
    await expect(page.locator('[data-testid="stage-character"][data-character="Hikari"]')).toHaveCount(0);
    await expect(page.getByTestId("nameplate")).toContainText("Hikari"); // still says the line
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("works with a finger: tap to select, then drag and resize", async ({ page, isMobile, context }) => {
    test.skip(!isMobile, "Touch flow");
    test.setTimeout(90_000);
    await enterDemo(page, "Sora");
    await createCharacter(page, "Mio", true);
    const id = await createStory(page, "Rainy Station", ["Mio"]);
    const block = await addBlock(page, "Character dialogue", "Then we wait.", "Mio");
    await block.getByRole("button", { name: "Arrange the scene" }).tap();
    const surface = block.getByTestId("arrange-surface");
    await surface.scrollIntoViewIfNeeded();
    const start = await inEditor(block, "Mio");
    const cdp = await context.newCDPSession(page);
    const swipe = async (el: Locator, dx: number, dy: number, grabY = 0.35) => {
      const [s, b] = [(await surface.boundingBox())!, (await el.boundingBox())!];
      const [x, y] = [b.x + b.width / 2, b.y + b.height * grabY];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (s.width * dx * i) / 500, y: y + (s.height * dy * i) / 500 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    // Swiping over something that isn't selected leaves it alone
    await swipe(item(block, "Mio"), 0, -30);
    near(await inEditor(block, "Mio"), start);
    await item(block, "Mio").tap();
    await expect(block.getByTestId("arrange-toolbar")).toContainText("Mio");
    await swipe(item(block, "Mio"), 20, -10);
    near(await inEditor(block, "Mio"), { ...start, x: start.x + 20, y: start.y - 10 }, 2);
    await swipe(block.getByTestId("resize-top-left"), 8, 25, 0.5);
    const placed = await inEditor(block, "Mio");
    expect(placed.h).toBeLessThan(start.h - 8);
    const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
    expect(scroll).toBeLessThanOrEqual(width + 1);
    await waitSaved(page);
    await page.goto(`/play/${id}?from=start`);
    near(await inPlayer(page, "Mio"), placed, 2);
  });
});
