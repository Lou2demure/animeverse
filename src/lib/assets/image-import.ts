/**
 * Browser-side helpers for the shared image importer (drag and drop, file
 * picker, Ctrl+V paste). Pure functions: no React, no network, so they can be
 * unit tested. The server still checks every file by its bytes
 * (`src/lib/utils/image-sniff.ts`); these checks only give earlier, clearer
 * messages.
 */

export const IMPORTABLE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

const EXT_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export const UNSUPPORTED_IMAGE_MESSAGE = "Only PNG, JPEG, WebP and GIF images are supported.";

/** The image type of a file, from its declared type or (when the browser gives none) its extension. */
export function importableImageType(file: Pick<File, "name" | "type">): string | null {
  const declared = file.type.toLowerCase();
  if ((IMPORTABLE_IMAGE_TYPES as readonly string[]).includes(declared)) return declared;
  if (declared) return null;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TYPES[ext] ?? null;
}

type ClipboardLike = Pick<DataTransfer, "files" | "types"> & { items?: DataTransfer["items"] };

/**
 * Every file in a paste or drop. Some browsers only expose pasted images
 * through `items`, so both lists are read (without duplicates).
 */
export function filesFromTransfer(data: ClipboardLike | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (data.items) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== "file") continue;
      const f = item.getAsFile();
      if (f && !files.some((x) => x === f || (x.name === f.name && x.size === f.size && x.type === f.type))) files.push(f);
    }
  }
  return files;
}

/** True when the clipboard or drop carries a link or web page snippet but no file (e.g. an image dragged from another site). */
export function hasOnlyLinkOrHtml(data: ClipboardLike | null): boolean {
  if (!data) return false;
  const types = Array.from(data.types ?? []);
  return types.includes("text/uri-list") || types.includes("text/html");
}

/** True when the clipboard carries plain text (a normal text paste). */
export function hasPlainText(data: ClipboardLike | null): boolean {
  return !!data && Array.from(data.types ?? []).includes("text/plain");
}

/** True when the element is somewhere the user types (inputs, text areas, rich text). */
export function isEditableTarget(el: EventTarget | null): boolean {
  if (!el || typeof (el as Element).closest !== "function") return false;
  const node = el as HTMLElement;
  if (node.isContentEditable) return true;
  const field = node.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
  if (!field) return false;
  if (field instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image", "hidden"].includes(field.type);
  }
  return true;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Pasted images usually arrive as "image.png" (every time). Give each one a
 * readable, unique name; it becomes the image's label or name, which the user
 * can change later. Files that already have a real name keep it.
 */
export function namePastedFile(file: File, index: number, now = new Date()): File {
  const generic = !file.name || /^image\.(png|jpe?g|gif|webp)$/i.test(file.name);
  if (!generic) return file;
  const ext = (importableImageType(file) ?? "image/png").split("/")[1].replace("jpeg", "jpg");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  const name = `Pasted image ${stamp}${index > 0 ? ` (${index + 1})` : ""}.${ext}`;
  return new File([file], name, { type: file.type || `image/${ext === "jpg" ? "jpeg" : ext}`, lastModified: file.lastModified });
}

export type StagedCheck = { ok: true } | { ok: false; reason: string };

/** First-pass check before preview: type only (decoding happens in the preview). */
export function checkImportable(file: File): StagedCheck {
  if (file.size === 0) return { ok: false, reason: "That file is empty." };
  if (!importableImageType(file)) return { ok: false, reason: UNSUPPORTED_IMAGE_MESSAGE };
  return { ok: true };
}
