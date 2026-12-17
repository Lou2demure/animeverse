import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fixture = (f: string) => path.join(process.cwd(), "tests", "fixtures", f);
const b64 = (f: string) => readFileSync(fixture(f)).toString("base64");

async function enterDemo(page: Page, name: string) {
  await page.goto("/login");
  await page.getByLabel("What should the characters call you?").fill(name);
  await page.getByRole("button", { name: "Enter demo" }).click();
  await expect(page).toHaveURL(/\/home$/);
}

/** Fires a paste event carrying the given files (what the browser does on Ctrl+V with images on the clipboard). */
async function pasteFiles(page: Page, files: { name: string; type: string; data: string }[], target = "body", extraText?: string) {
  await page.evaluate(
    ({ files, target, extraText }) => {
      const dt = new DataTransfer();
      for (const f of files) {
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      if (extraText) dt.setData("text/plain", extraText);
      const el = document.querySelector(target) ?? document.body;
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    { files, target, extraText },
  );
}

/** Fires drag events carrying files onto the importer's drop area. */
async function dropFiles(page: Page, testId: string, files: { name: string; type: string; data: string }[]) {
  await page.evaluate(
    ({ files, testId }) => {
      const dt = new DataTransfer();
      for (const f of files) {
        const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
        dt.items.add(new File([bytes], f.name, { type: f.type }));
      }
      const zone = document.querySelector(`[data-testid="${testId}"] > div`)!;
      zone.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      zone.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    { files, testId },
  );
}

test.describe("Shared image importer: paste, drop, choose, preview", () => {
  test("backgrounds: paste with preview, cancel, multiple, invalid files, drop", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enterDemo(page, "Paster");
    await page.goto("/assets?tab=backgrounds");
    await page.waitForLoadState("networkidle"); // the paste listener attaches once the page is interactive
    const preview = page.getByTestId("import-preview");

    // A pasted image is previewed (with its real size) and nothing is uploaded until confirmed.
    await pasteFiles(page, [{ name: "image.png", type: "image/png", data: b64("rooftop.png") }]);
    await expect(preview).toBeVisible();
    await expect(preview.getByTestId("import-preview-item")).toHaveCount(1);
    await expect(preview).toContainText(/Pasted image .+\.png/);
    await expect(preview).toContainText(/\d+×\d+/);
    await expect(preview).toContainText("your backgrounds");

    // Cancel discards it.
    await preview.getByRole("button", { name: "Cancel" }).click();
    await expect(preview).toBeHidden();
    await expect(page.getByTestId("background-card")).toHaveCount(0);

    // Several images at once, one of them not an image: only the good ones import.
    await pasteFiles(page, [
      { name: "image.png", type: "image/png", data: b64("rooftop.png") },
      { name: "confession.jpg", type: "image/jpeg", data: b64("confession.jpg") },
      { name: "broken.png", type: "image/png", data: b64("not-an-image.png") },
      { name: "notes.pdf", type: "application/pdf", data: btoa("%PDF-1.4") },
    ]);
    await expect(preview.getByTestId("import-preview-item")).toHaveCount(4);
    await expect(preview.getByText(/couldn't be read as an image/)).toBeVisible();
    await expect(preview.getByText(/Only PNG, JPEG, WebP and GIF images are supported/)).toHaveCount(2);
    await preview.getByRole("button", { name: "Import 2 images" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(2);
    await expect(page.getByTestId("upload-progress")).toContainText("confession.jpg uploaded");
    await expect(page.getByTestId("upload-progress")).toContainText("notes.pdf: Only PNG");

    await expect(page.getByTestId("background-card").filter({ hasText: /Pasted image/ })).toHaveCount(1);

    // Clipboard without an image: helpful message, nothing staged.
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "just some words");
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.getByTestId("import-notice")).toContainText("doesn't contain an image");

    // Typing in the search box: a normal text paste is left alone.
    await page.getByLabel("Search backgrounds").focus();
    await pasteFiles(page, [], 'input[aria-label="Search backgrounds"]', "rooftop");
    await expect(preview).toBeHidden();

    // Drag and drop goes through the same preview.
    await dropFiles(page, "background-importer", [{ name: "dropped.png", type: "image/png", data: b64("rooftop.png") }]);
    await expect(preview.getByTestId("import-preview-item")).toHaveCount(1);
    await preview.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("background-card")).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test("real Ctrl+V from the system clipboard", async ({ page, context, browserName }, info) => {
    test.skip(info.project.name !== "desktop" || browserName !== "chromium", "clipboard permissions are Chromium desktop only");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await enterDemo(page, "Clipboard");
    await page.goto("/assets?tab=illustrations");
    await page.waitForLoadState("networkidle");
    await page.evaluate(async (data) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
    }, b64("hikari.png"));
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+V");
    const preview = page.getByTestId("import-preview");
    await expect(preview.getByTestId("import-preview-item")).toHaveCount(1);
    await preview.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("illustration-card")).toHaveCount(1);
  });

  test("character art: paste goes to that character only, slots still upload directly", async ({ page }) => {
    await enterDemo(page, "Artist");
    await page.goto("/characters/new");
    await page.getByLabel("Name", { exact: true }).fill("Hikari");
    await page.getByRole("button", { name: "Create character" }).click();
    await expect(page).toHaveURL(/tab=references/);
    await page.waitForLoadState("networkidle");

    await pasteFiles(page, [{ name: "image.png", type: "image/png", data: b64("hikari.png") }]);
    const preview = page.getByTestId("import-preview");
    await expect(preview).toContainText("Hikari's art");
    await preview.getByRole("button", { name: "Import image" }).click();
    await expect(page.getByTestId("art-tile")).toHaveCount(1);

    // Pasted art did not land in the background library.
    await page.goto("/assets?tab=backgrounds");
    await expect(page.getByTestId("background-card")).toHaveCount(0);
  });
});
