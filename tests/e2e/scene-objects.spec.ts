import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addBlock, chooseFile, clickOn, createCharacter, createOlderStory, createStory, enterDemo, fixture, readStory, waitSaved } from "./helpers";

test.describe("Objects on a scene", () => {
  test.skip(({ isMobile }) => isMobile, "Mouse and keyboard flow; the phone check is below");

  type Shape = { x: number; y: number; w: number; h: number; turn: number };
  /** An object's untransformed place on its stage, in % of the stage, and how far it is turned. */
  const measure = async (stage: Locator, el: Locator): Promise<Shape> =>
    el.evaluate((e, s) => {
      const [st, b] = [s!.getBoundingClientRect(), e.getBoundingClientRect()];
      const { offsetWidth: w, offsetHeight: h } = e as HTMLElement;
      const pct = (n: number, of: number) => (n / of) * 100;
      return { x: pct(b.x + b.width / 2 - st.x, st.width), y: pct(b.y + b.height / 2 - st.y, st.height), w: pct(w, st.width), h: pct(h, st.height), turn: parseFloat(getComputedStyle(e).rotate) || 0 };
    }, await stage.elementHandle());
  const near = (a: Shape, b: Shape, within = 1.2) => {
    for (const k of ["x", "y", "w", "h", "turn"] as const) expect(Math.abs(a[k] - b[k]), `${k}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`).toBeLessThan(within);
  };

  /** Really copies the picture, so that Ctrl+V does what it does for people. */
  async function copyImage(page: Page, file: string) {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(async (b64) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    }, fs.readFileSync(fixture(file)).toString("base64"));
  }
  async function dropFile(target: Locator, file: string, type: string, at: { x: number; y: number }) {
    await target.evaluate(
      (el, { b64, file, type, at }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], file, { type }));
        const r = el.getBoundingClientRect();
        const init = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + r.width * at.x, clientY: r.y + r.height * at.y };
        for (const name of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(name, init));
      },
      { b64: fs.readFileSync(fixture(file)).toString("base64"), file, type, at },
    );
  }
  async function drag(page: Page, el: Locator, dx: number, dy: number) {
    const b = (await el.boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  }

  test("paste, drop and upload images without a character; move, resize, turn, layer, save and play them", async ({ page }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const outside: string[] = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url()) && (new URL(r.url()).hostname !== "localhost" || r.url().includes("/api/ai"))) outside.push(r.url());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page, "Aoi");
    await createCharacter(page, "Hikari", true);
    const id = await createStory(page, "Gym", ["Hikari"]);

    // ---- Paste onto a scene that has no blocks and no characters ----
    await page.getByRole("button", { name: "Edit scene" }).click();
    const big = page.getByTestId("scene-editor");
    const items = big.getByTestId("arrange-item");
    const surface = big.getByTestId("arrange-surface");
    const toolbar = big.getByTestId("arrange-toolbar");
    const tool = (name: string | RegExp) => toolbar.getByRole("button", { name });
    await copyImage(page, "basketball.png");
    await page.keyboard.press("Control+V");
    await expect(items).toHaveCount(1);
    await expect(toolbar).toContainText("Pasted image 1"); // selected right away
    await expect(page.getByTestId("undo")).toContainText("is on Scene 1");
    // The same picture again is stored once, and doesn't hide the first
    await page.keyboard.press("Control+V");
    await expect(items).toHaveCount(2);
    const spots = await items.evaluateAll((els) => els.map((e) => (e as HTMLElement).style.left));
    expect(new Set(spots).size).toBe(2);
    await tool("Delete").click();
    await expect(items).toHaveCount(1);

    // ---- A paste without an image says what to do instead ----
    await page.evaluate(() => navigator.clipboard.writeText("just words"));
    await page.keyboard.press("Control+V");
    await expect(big.getByTestId("canvas-notice")).toContainText("no image to paste");
    await expect(big.getByTestId("canvas-notice").getByRole("button", { name: "Upload image" })).toBeVisible();
    await big.getByRole("button", { name: "Close this message" }).click();

    // ---- Drop a file where it should go; a file that isn't a picture is explained ----
    await dropFile(surface, "letter.webp", "image/webp", { x: 0.25, y: 0.3 });
    await expect(items).toHaveCount(2);
    const letter = big.locator('[data-name="letter"]');
    const dropped = await measure(surface, letter);
    expect(Math.abs(dropped.x - 25)).toBeLessThan(1);
    expect(Math.abs(dropped.y - 30)).toBeLessThan(1);
    expect((dropped.w * 16) / (dropped.h * 9)).toBeCloseTo(2, 1); // its own shape
    await dropFile(surface, "not-audio.mp3", "audio/mpeg", { x: 0.5, y: 0.5 });
    await expect(big.getByTestId("upload-error")).toContainText("Only PNG, JPEG, WebP and GIF");
    await big.getByRole("button", { name: "Dismiss not audio" }).click();

    // ---- Upload with the button ----
    await chooseFile(page, big.getByRole("button", { name: "Upload image" }), "confession.jpg");
    await expect(items).toHaveCount(3);
    await tool("Delete").click();
    await expect(items).toHaveCount(2);

    // ---- Move, resize (keeping the shape), turn ----
    await surface.click({ position: { x: 5, y: 5 } });
    await letter.click();
    await drag(page, letter, 120, 60);
    const movedTo = await measure(surface, letter);
    expect(movedTo.x).toBeGreaterThan(dropped.x + 7);
    await drag(page, big.getByTestId("resize-bottom-right"), 80, 40);
    const bigger = await measure(surface, letter);
    expect(bigger.w).toBeGreaterThan(movedTo.w + 4);
    expect(bigger.w / bigger.h).toBeCloseTo(movedTo.w / movedTo.h, 1);
    await drag(page, big.getByTestId("rotate-handle"), 150, 60);
    const turned = await measure(surface, letter);
    expect(turned.turn).toBeGreaterThan(20);
    expect(Math.abs(turned.x - bigger.x)).toBeLessThan(0.6);
    // Resizing a turned object still follows its own sides
    await drag(page, big.getByTestId("resize-bottom-right"), 0, 60);
    const resized = await measure(surface, letter);
    expect(resized.h).toBeGreaterThan(turned.h);
    expect(resized.w / resized.h).toBeCloseTo(turned.w / turned.h, 1);
    expect(resized.turn).toBeCloseTo(turned.turn, 0);

    // ---- Reset, undo ----
    await tool("Reset position and size").click();
    expect((await measure(surface, letter)).turn).toBe(0);
    await page.getByTestId("undo").getByRole("button", { name: "Undo" }).click();
    near(await measure(surface, letter), resized);

    // ---- Duplicate and delete ----
    await tool("Duplicate").click();
    await expect(letter).toHaveCount(2);
    near(await measure(surface, letter.nth(1)), { ...resized, x: resized.x + 5, y: resized.y + 5 });
    await page.keyboard.press("Escape");
    await letter.nth(1).focus();
    await page.keyboard.press("Delete");
    await expect(letter).toHaveCount(1);

    // ---- Keep one in the library ----
    await big.locator('[data-name="Pasted image 1"]').focus();
    await tool(/^Save to library/).click();
    await expect(tool("In your library")).toBeVisible();
    await big.getByRole("button", { name: "Done" }).click();

    // ---- With a character: behind and in front ----
    await addBlock(page, "Character dialogue", "Catch!", "Hikari");
    await addBlock(page, "Scene narration", "The ball flies.");
    await page.getByTestId("block").first().locator("textarea").click();
    await page.getByRole("button", { name: "Edit scene" }).click();
    await expect(items).toHaveCount(3);
    const order = (root: Locator, sprite: string) =>
      root.locator(`[data-testid="${sprite}"], [data-testid="stage-picture"]`).evaluateAll((els) =>
        els.map((e) => ({ z: Number(getComputedStyle(e).zIndex), name: e.getAttribute("data-picture") ?? e.querySelector("img")?.alt ?? "" })).sort((a, b) => a.z - b.z).map((e) => e.name),
      );
    await big.getByRole("button", { name: "Hikari", exact: true }).click();
    await tool("Bring forward").click();
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Pasted image 1", "Hikari", "letter"]);
    await big.getByRole("button", { name: "Pasted image 1", exact: true }).click();
    const ball = await measure(surface, big.locator('[data-name="Pasted image 1"]'));
    await big.getByRole("button", { name: "Done" }).click();

    // ---- Saved, and the same after a refresh ----
    await waitSaved(page);
    await page.reload();
    await page.getByTestId("block").first().locator("textarea").click();
    await page.getByRole("button", { name: "Edit scene" }).click();
    await expect(items).toHaveCount(3);
    near(await measure(surface, letter), resized);
    await expect.poll(() => order(big, "frame-sprite")).toEqual(["Pasted image 1", "Hikari", "letter"]);
    const hikari = await measure(surface, big.locator('[data-name="Hikari"]'));

    // ---- The player draws the same scene, on any screen ----
    await page.goto(`/play/${id}?from=start`);
    const stage = page.getByTestId("visual-stage");
    const picture = (name: string) => page.locator(`[data-testid="stage-picture"][data-picture="${name}"]`);
    const check = async () => {
      await expect(picture("letter").locator("img")).toBeVisible();
      await page.waitForTimeout(700);
      near(await measure(stage, picture("letter")), resized);
      near(await measure(stage, picture("Pasted image 1")), ball);
      expect(await order(stage, "stage-character")).toEqual(["Pasted image 1", "Hikari", "letter"]);
      near(await measure(stage, page.locator('[data-testid="stage-character"]')), hikari);
    };
    await check();
    await page.setViewportSize({ width: 900, height: 700 });
    await check();
    await clickOn(page);
    await expect(picture("letter")).toBeVisible(); // stays for the whole scene

    // ---- The library has the one that was saved; the other is listed apart ----
    await page.goto("/assets?tab=illustrations");
    await expect(page.getByTestId("illustration-card")).toHaveCount(1);
    await expect(page.getByTestId("illustration-card")).toContainText("Pasted image 1");
    await expect(page.getByTestId("scene-object")).toHaveCount(2); // the letter, and the upload that was taken off again
    await expect(page.getByTestId("scene-objects")).toContainText("letter");

    expect(outside).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("pasting next to the script, replacing an object's picture, and text pastes stay text", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await enterDemo(page, "Ren");
    await createStory(page, "Desk");
    const block = await addBlock(page, "Scene narration", "");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => navigator.clipboard.writeText("A quiet room."));
    await block.locator("textarea").click();
    await page.keyboard.press("Control+V");
    await expect(block.locator("textarea")).toHaveValue("A quiet room.");
    const side = page.getByTestId("side-preview");
    await expect(side.getByTestId("canvas-notice")).toHaveCount(0);
    await copyImage(page, "basketball.png");
    await side.getByTestId("arrange-surface").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+V");
    await expect(side.getByTestId("arrange-item")).toHaveCount(1);
    await side.getByRole("button", { name: "Replace image" }).click();
    await chooseFile(page, page.getByRole("dialog").getByRole("button", { name: "Upload image" }), "letter.webp");
    await expect(side.locator('[data-name="letter"]')).toHaveCount(1);
    await expect(side.getByTestId("arrange-item")).toHaveCount(1);
  });

  test("a story from before Scenarios were removed keeps its places, cast and text", async ({ page }) => {
    await enterDemo(page, "Kai");
    await createCharacter(page, "Hikari", true);
    await createCharacter(page, "Stranger");
    await page.goto("/assets?tab=backgrounds");
    await chooseFile(page, page.getByRole("button", { name: "Upload backgrounds" }), "rooftop.png");
    await page.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(1);
    const id = await createOlderStory(page, "Old Days", ["Hikari"], [{ name: "Roof", background: "rooftop" }]);
    await expect(page.getByTestId("story-cast")).toContainText("Hikari");
    await expect(page.getByTestId("story-cast")).not.toContainText("Stranger");
    await expect(page.getByTestId("scene-background")).toContainText("Roof");
    await addBlock(page, "Character dialogue", "Still here.", "Hikari");
    await waitSaved(page);
    await page.goto(`/play/${id}?from=start`);
    await expect(page.getByTestId("visual-stage").getByRole("img", { name: /^rooftop/i })).toBeVisible();
    expect(await readStory(page)).toEqual([{ who: "Hikari", text: "Still here." }]);
  });
});

test("on a phone an image can be uploaded onto the scene and the tools fit", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone check");
  await enterDemo(page, "Sora");
  await createStory(page, "Pocket");
  await page.getByRole("button", { name: "Edit scene" }).tap();
  const big = page.getByTestId("scene-editor");
  await chooseFile(page, big.getByRole("button", { name: "Upload image" }), "basketball.png");
  await expect(big.getByTestId("arrange-toolbar")).toContainText("basketball");
  await expect(big.getByTestId("rotate-handle")).toBeVisible();
  const { scroll, width } = await big.evaluate((e) => ({ scroll: e.scrollWidth, width: window.innerWidth }));
  expect(scroll).toBeLessThanOrEqual(width);
});
