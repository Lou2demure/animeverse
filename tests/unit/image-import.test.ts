import { describe, expect, it } from "vitest";
import { checkImportable, filesFromTransfer, hasOnlyLinkOrHtml, hasPlainText, importableImageType, namePastedFile } from "@/lib/assets/image-import";

const file = (name: string, type: string, bytes = 4) => new File([new Uint8Array(bytes)], name, { type });

function transfer(files: File[], types: string[], itemFiles: File[] = []) {
  const items = itemFiles.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f }));
  return { files: files as unknown as FileList, types, items: items as unknown as DataTransferItemList };
}

describe("image importer helpers", () => {
  it("accepts the four supported types, by declared type or extension", () => {
    expect(importableImageType(file("a.png", "image/png"))).toBe("image/png");
    expect(importableImageType(file("a.JPG", ""))).toBe("image/jpeg");
    expect(importableImageType(file("a.webp", ""))).toBe("image/webp");
    expect(importableImageType(file("a.gif", "image/gif"))).toBe("image/gif");
    expect(importableImageType(file("a.svg", "image/svg+xml"))).toBeNull();
    expect(importableImageType(file("a.bmp", "image/bmp"))).toBeNull();
    expect(importableImageType(file("a.heic", "image/heic"))).toBeNull();
    // a declared non-image type wins over a misleading extension
    expect(importableImageType(file("notes.png", "text/plain"))).toBeNull();
  });

  it("explains unsupported and empty files", () => {
    expect(checkImportable(file("a.png", "image/png"))).toEqual({ ok: true });
    expect(checkImportable(file("a.pdf", "application/pdf"))).toEqual({ ok: false, reason: expect.stringMatching(/Only PNG, JPEG, WebP and GIF/) });
    expect(checkImportable(file("a.png", "image/png", 0))).toEqual({ ok: false, reason: "That file is empty." });
  });

  it("reads files from both the file list and the item list without duplicates", () => {
    const a = file("image.png", "image/png");
    const b = file("other.png", "image/png");
    expect(filesFromTransfer(transfer([a], ["Files"], [a]))).toEqual([a]);
    expect(filesFromTransfer(transfer([], ["Files"], [a, b]))).toEqual([a, b]);
    expect(filesFromTransfer(null)).toEqual([]);
  });

  it("recognises link or text pastes", () => {
    expect(hasOnlyLinkOrHtml(transfer([], ["text/html", "text/plain"]))).toBe(true);
    expect(hasOnlyLinkOrHtml(transfer([], ["text/uri-list"]))).toBe(true);
    expect(hasOnlyLinkOrHtml(transfer([], ["Files"]))).toBe(false);
    expect(hasPlainText(transfer([], ["text/plain"]))).toBe(true);
    expect(hasPlainText(transfer([], ["Files"]))).toBe(false);
  });

  it("gives pasted images a readable unique name and keeps their bytes and type", async () => {
    const now = new Date(2026, 11, 17, 21, 5, 9);
    const pasted = file("image.png", "image/png", 10);
    const first = namePastedFile(pasted, 0, now);
    const second = namePastedFile(pasted, 1, now);
    expect(first.name).toBe("Pasted image 2026-12-17 21.05.09.png");
    expect(second.name).toBe("Pasted image 2026-12-17 21.05.09 (2).png");
    expect(first.type).toBe("image/png");
    expect(first.size).toBe(10);
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(new Uint8Array(await pasted.arrayBuffer()));
    // a real file name (e.g. a file copied in Explorer) is kept
    const named = file("hikari.png", "image/png");
    expect(namePastedFile(named, 0, now)).toBe(named);
  });
});
