import { prepareImageForUpload } from "@/lib/utils/prepare-upload";

/** Browser-side upload to /api/assets/upload (one file per request). */
export async function uploadAsset(opts: {
  file: File;
  target: "character" | "background" | "illustration" | "object" | "story";
  characterId?: string;
  storyId?: string;
  replaceId?: string;
  meta?: Record<string, unknown>;
}): Promise<{ ok: true; asset: unknown } | { ok: false; error: string }> {
  try {
    const file = await prepareImageForUpload(opts.file);
    const body = new FormData();
    body.set("file", file);
    body.set("target", opts.target);
    if (opts.characterId) body.set("characterId", opts.characterId);
    if (opts.storyId) body.set("storyId", opts.storyId);
    if (opts.replaceId) body.set("replaceId", opts.replaceId);
    if (opts.meta) body.set("meta", JSON.stringify(opts.meta));
    const res = await fetch("/api/assets/upload", { method: "POST", body });
    const json = await res.json().catch(() => null);
    if (!json) return { ok: false, error: res.status === 413 ? "That file is too large." : `Upload failed (${res.status})` };
    return json.ok ? { ok: true, asset: json.asset } : { ok: false, error: json.error ?? "Upload failed" };
  } catch {
    return { ok: false, error: "Network error. Check your connection and try again." };
  }
}

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

/** Opens a file picker and resolves with the chosen files (empty if cancelled). */
export function pickFiles(multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = IMAGE_ACCEPT;
    input.multiple = multiple;
    input.hidden = true;
    // Some browsers only fire change for inputs that are in the document.
    document.body.appendChild(input);
    const done = (files: File[]) => {
      input.remove();
      resolve(files);
    };
    input.onchange = () => done(Array.from(input.files ?? []));
    input.addEventListener("cancel", () => done([]));
    input.click();
  });
}
