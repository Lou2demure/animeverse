import "server-only";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import type { AppUser } from "@/lib/data/types";
import { getFileStorage } from "@/lib/storage";
import { LIBRARY_BUCKET, readUploadedImage } from "./assets";

/**
 * Custom story thumbnails. One WebP per story, kept in its original
 * proportions; the cards crop it when they draw it. Like other images, a new
 * file is stored first and the old one is removed only once the story points
 * at the new one, so a failure never leaves a broken picture.
 */
type Ctx = { user: AppUser; repo: DataRepository };

const FOLDER = "story-thumbnails";
/** Sharp on a high-density card or the home banner, and still a small file. */
const EDGE = 1280;

const newKey = (user: AppUser) => `${user.id}/${FOLDER}/${crypto.randomUUID()}.webp`;

export async function removeThumbnailFile(path: string | null) {
  if (path) await getFileStorage().remove(LIBRARY_BUCKET, [path]).catch((e) => console.error("[storage] orphaned thumbnail", e));
}

/** Stores the bytes and points the story at them; returns the new path. */
async function store(ctx: Ctx, scriptId: string, webp: Uint8Array): Promise<string> {
  const key = newKey(ctx.user);
  await getFileStorage().put(LIBRARY_BUCKET, key, webp, "image/webp");
  let previous: string | null;
  try {
    previous = await ctx.repo.setScriptThumbnail(scriptId, key);
  } catch (err) {
    await removeThumbnailFile(key);
    throw err;
  }
  await removeThumbnailFile(previous);
  return key;
}

/** Sets or replaces a story's thumbnail. */
export async function uploadStoryThumbnail(ctx: Ctx, scriptId: string, file: File): Promise<string> {
  if (!(await ctx.repo.getScript(scriptId))) throw new NotFoundError("Story");
  const { preview } = await readUploadedImage(file, EDGE);
  return store(ctx, scriptId, new Uint8Array(preview));
}

export async function removeStoryThumbnail(ctx: Ctx, scriptId: string) {
  await removeThumbnailFile(await ctx.repo.setScriptThumbnail(scriptId, null));
}

/** Gives a copied story its own copy of the file, so deleting one never affects the other. */
export async function copyStoryThumbnail(ctx: Ctx, from: string, toScriptId: string) {
  const file = await getFileStorage().get(LIBRARY_BUCKET, from);
  if (file) await store(ctx, toScriptId, file.bytes);
}
