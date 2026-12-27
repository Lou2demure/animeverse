import { expect, test, type Locator } from "@playwright/test";
import sharp from "sharp";
import { addBlock, createCharacter, createScenario, enterDemo, readStory, waitSaved, writeStory } from "./helpers";

/** The picture inside a cover, once it has really loaded. */
async function shownImage(cover: Locator) {
  const img = cover.locator("img");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe("cover");
  return (await img.getAttribute("src"))!;
}

test.describe("Story thumbnails", () => {
  test.use({ actionTimeout: 10_000 });

  test("upload, replace and remove; shown on every story list, with a placeholder otherwise", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const upload = async (button: string, file: { name: string; mimeType: string; buffer: Buffer }) => {
      const chooser = page.waitForEvent("filechooser");
      await editor.getByRole("button", { name: button }).click();
      await (await chooser).setFiles(file);
    };
    const image = (width: number, height: number, color: string) => sharp({ create: { width, height, channels: 3, background: color } });
    const editor = page.getByTestId("thumbnail-editor");
    const cover = editor.getByTestId("story-cover");
    const card = page.getByTestId("script-card").first();

    await enterDemo(page, "Rin");
    await createCharacter(page, "Hikari");
    await createScenario(page, "Seiran", ["Hikari"]);
    const id = await writeStory(page);
    await expect(cover.getByTestId("cover-placeholder")).toBeVisible();
    await expect(editor.getByRole("button", { name: "Remove" })).toHaveCount(0);
    await addBlock(page, "Scene narration", "The bell rings.");

    // Tall art, as a PNG: cropped to the card's shape, not stretched.
    await upload("Upload thumbnail", { name: "tall.png", mimeType: "image/png", buffer: await image(600, 1200, "#a24a7d").png().toBuffer() });
    await expect(editor.getByText("Thumbnail saved.")).toBeVisible();
    const first = await shownImage(cover);
    const box = (await cover.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
    await waitSaved(page);

    // A file that isn't an image is refused and changes nothing.
    await upload("Replace", { name: "x.png", mimeType: "image/png", buffer: Buffer.from("nope") });
    await expect(editor.getByRole("alert")).toContainText("Only PNG, JPEG, WebP");
    expect(await shownImage(cover)).toBe(first);

    await upload("Replace", { name: "wide.webp", mimeType: "image/webp", buffer: await image(1600, 900, "#6b6aa8").webp().toBuffer() });
    await expect(editor.getByText("Thumbnail replaced.")).toBeVisible();
    const second = await shownImage(cover);
    expect(second).not.toBe(first);
    expect((await page.request.get(first)).status()).toBe(404);

    // Writing goes on without a save conflict.
    await addBlock(page, "Scene narration", "Nobody moves.");
    await waitSaved(page);

    await page.getByRole("link", { name: "Your stories" }).click();
    expect(await shownImage(card.getByTestId("story-cover"))).toBe(second);
    await page.goto("/home");
    expect(await shownImage(card.getByTestId("story-cover"))).toBe(second);
    await page.goto(`/stories/${id}/edit`);
    expect(await shownImage(cover)).toBe(second);
    await page.getByRole("link", { name: "Seiran" }).click();
    expect(await shownImage(page.getByTestId("scenario-stories").getByTestId("story-cover"))).toBe(second);

    // A copy has its own picture; it survives the original losing its one.
    await page.goto("/stories");
    await card.getByRole("button", { name: "Duplicate story" }).click();
    await expect(page.getByTestId("script-card")).toHaveCount(2);
    const copy = page.getByTestId("script-card").filter({ hasText: "(copy)" });
    const original = page.getByTestId("script-card").filter({ hasNotText: "(copy)" });
    const copied = await shownImage(copy.getByTestId("story-cover"));
    expect(copied).not.toBe(second);

    await page.goto(`/stories/${id}/edit`);
    await editor.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(editor.getByText("Thumbnail removed.")).toBeVisible();
    await expect(cover.getByTestId("cover-placeholder")).toBeVisible();
    await page.goto("/stories");
    await expect(original.getByTestId("cover-placeholder")).toBeVisible();
    await shownImage(copy.getByTestId("story-cover"));

    // A file that can't be loaded falls back to the placeholder, never a broken image.
    await page.route(`**${copied}`, (r) => r.fulfill({ status: 404 }));
    await page.reload();
    await expect(copy.getByTestId("cover-placeholder")).toBeVisible();
    await page.unroute(`**${copied}`);

    // Stories still play from the start, as often as you like.
    for (let i = 0; i < 2; i++) {
      await page.goto(`/play/${id}?from=start`);
      expect((await readStory(page)).map((l) => l.text)).toEqual(["The bell rings.", "Nobody moves."]);
    }
    expect(errors).toEqual([]);
  });

  test("another person can't set a thumbnail on your story", async ({ page, browser }) => {
    await enterDemo(page, "Rin");
    await createCharacter(page, "Hikari");
    await createScenario(page, "Seiran", ["Hikari"]);
    const id = await writeStory(page);
    const other = await (await browser.newContext()).newPage();
    await enterDemo(other, "Mallory");
    const buffer = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#000" } }).png().toBuffer();
    const res = await other.request.post("/api/assets/upload", { multipart: { file: { name: "a.png", mimeType: "image/png", buffer }, target: "story", storyId: id } });
    expect(res.status()).toBe(404);
    await page.reload();
    await expect(page.getByTestId("thumbnail-editor").getByTestId("cover-placeholder")).toBeVisible();
    await other.context().close();
  });
});
