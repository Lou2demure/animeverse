import "server-only";
import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_CHARACTER,
  MAX_LIBRARY_ASSETS,
  MAX_SCENE_OBJECTS,
  SCENE_ONLY_TAG,
  imageMetaSchema,
  isInLibrary,
  libraryMetaSchema,
  type CharacterImage,
  type Illustration,
  type ImageMeta,
  type LibraryAsset,
  type LibraryKind,
  type LibraryMeta,
  type StoredImageFile,
} from "@/lib/data/schemas";
import type { AppUser } from "@/lib/data/types";
import { getFileStorage, type Bucket } from "@/lib/storage";
import { sniffImage } from "@/lib/utils/image-sniff";

/**
 * Upload pipeline for every user-uploaded image (character art, backgrounds,
 * illustrations). Nothing here generates images.
 *
 *   validate (size, magic bytes, pixel limits) → store original
 *   → store a WebP thumbnail (alpha kept for transparent sprites)
 *   → write the DB row (files are removed again if that fails)
 *
 * Replacing an image stores the new file first and removes the old one only
 * after the row points at the new file, so a failure never leaves a broken
 * reference.
 */
type Ctx = { user: AppUser; repo: DataRepository };

import { UserFacingError } from "@/lib/utils/errors";
export { UserFacingError };

const THUMB_EDGE = 480;
/** Guards against decompression bombs (e.g. a tiny PNG that expands to 100k×100k). */
const MAX_PIXELS = 40_000_000;

export const LIBRARY_FOLDER: Record<LibraryKind, string> = { background: "backgrounds", illustration: "illustrations" };
export const LIBRARY_BUCKET: Bucket = "scene-assets";

/** Checks an uploaded image (size, real type, pixel limits) and renders a WebP that fits in `edge` pixels, upright and uncropped. */
export async function readUploadedImage(file: File, edge: number) {
  if (file.size === 0) throw new UserFacingError("That file is empty.");
  if (file.size > MAX_IMAGE_BYTES) throw new UserFacingError("Images must be 10 MB or smaller.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) throw new UserFacingError("Only PNG, JPEG, WebP and GIF images are supported.");

  let meta: Metadata;
  let preview: Buffer;
  try {
    const img = sharp(bytes, { limitInputPixels: MAX_PIXELS, animated: false });
    meta = await img.metadata();
    preview = await img
      .rotate()
      .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80, alphaQuality: 90 })
      .toBuffer();
  } catch {
    throw new UserFacingError("That image couldn't be read. It may be damaged or too large.");
  }
  return { bytes, kind, meta, preview };
}

async function storeImage(user: AppUser, bucket: Bucket, folder: string, file: File, id: string = crypto.randomUUID()): Promise<StoredImageFile> {
  const { bytes, kind, meta, preview: thumb } = await readUploadedImage(file, THUMB_EDGE);

  const key = `${user.id}/${folder}/${id}.${kind.ext}`;
  const thumbKey = `${user.id}/${folder}/${id}.thumb.webp`;
  const storage = getFileStorage();
  await storage.put(bucket, key, bytes, kind.mime);
  try {
    await storage.put(bucket, thumbKey, new Uint8Array(thumb), "image/webp");
  } catch (err) {
    await storage.remove(bucket, [key]).catch(() => undefined);
    throw err;
  }
  return {
    storagePath: key,
    thumbnailPath: thumbKey,
    width: meta.width ?? null,
    height: meta.height ?? null,
    contentType: kind.mime,
    byteSize: bytes.byteLength + thumb.byteLength,
    hasAlpha: !!meta.hasAlpha,
  };
}

export async function removeStoredImage(bucket: Bucket, f: Pick<StoredImageFile, "storagePath" | "thumbnailPath">) {
  const keys = [f.storagePath, f.thumbnailPath].filter((k): k is string => !!k);
  if (keys.length) await getFileStorage().remove(bucket, keys).catch((e) => console.error("[storage] orphaned files", e));
}

async function withRollback<T>(bucket: Bucket, stored: StoredImageFile, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    await removeStoredImage(bucket, stored);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Character images
// ---------------------------------------------------------------------------
export async function uploadCharacterImage(ctx: Ctx, characterId: string, file: File, meta: Partial<ImageMeta>): Promise<CharacterImage> {
  const character = await ctx.repo.getCharacter(characterId);
  if (!character) throw new NotFoundError("Character");
  if (character.images.length >= MAX_IMAGES_PER_CHARACTER) {
    throw new UserFacingError(`A character can have up to ${MAX_IMAGES_PER_CHARACTER} images.`);
  }
  const parsed = imageMetaSchema.parse({
    ...meta,
    category: meta.category ?? (character.images.length === 0 ? "main" : "other"),
    label: meta.label ?? file.name.replace(/\.[^.]+$/, "").slice(0, 80),
  });
  if (parsed.category === "expression" && !parsed.expression) parsed.expression = "neutral";
  const stored = await storeImage(ctx.user, "character-images", characterId, file);
  return withRollback("character-images", stored, () => ctx.repo.addCharacterImage(characterId, stored, parsed));
}

export async function replaceCharacterImage(ctx: Ctx, characterId: string, imageId: string, file: File) {
  const character = await ctx.repo.getCharacter(characterId);
  if (!character?.images.some((i) => i.id === imageId)) throw new NotFoundError("Image");
  const stored = await storeImage(ctx.user, "character-images", characterId, file);
  const previous = await withRollback("character-images", stored, () => ctx.repo.replaceCharacterImageFile(characterId, imageId, stored));
  await removeStoredImage("character-images", previous);
}

export async function moveCharacterImage(ctx: Ctx, characterId: string, imageId: string, toCharacterId: string) {
  if (characterId === toCharacterId) return;
  const target = await ctx.repo.getCharacter(toCharacterId);
  if (!target) throw new NotFoundError("Character");
  if (target.images.length >= MAX_IMAGES_PER_CHARACTER) {
    throw new UserFacingError(`${target.name} already has ${MAX_IMAGES_PER_CHARACTER} images.`);
  }
  // The file stays where it is: keys only need to sit under the owner's folder.
  await ctx.repo.moveCharacterImage(characterId, imageId, toCharacterId);
}

export async function deleteCharacterImage(ctx: Ctx, characterId: string, imageId: string) {
  const character = await ctx.repo.getCharacter(characterId);
  const image = character?.images.find((i) => i.id === imageId);
  if (!image) throw new NotFoundError("Image");
  await ctx.repo.deleteCharacterImage(characterId, imageId);
  await removeStoredImage("character-images", image);
}

// ---------------------------------------------------------------------------
// Backgrounds and illustrations
// ---------------------------------------------------------------------------
export async function uploadLibraryAsset<K extends LibraryKind>(
  ctx: Ctx,
  kind: K,
  file: File,
  meta: Partial<LibraryMeta<K>>,
): Promise<LibraryAsset<K>> {
  const existing = (await ctx.repo.listLibraryAssets(kind)).filter(isInLibrary);
  if (existing.length >= MAX_LIBRARY_ASSETS) {
    throw new UserFacingError(`You can keep up to ${MAX_LIBRARY_ASSETS} ${LIBRARY_FOLDER[kind]}. Delete some to make room.`);
  }
  const parsed = libraryMetaSchema[kind].safeParse({
    ...meta,
    name: meta.name || file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 80) || "Untitled",
  });
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Check the details and try again.");
  const stored = await storeImage(ctx.user, LIBRARY_BUCKET, LIBRARY_FOLDER[kind], file);
  return withRollback(LIBRARY_BUCKET, stored, () => ctx.repo.addLibraryAsset(kind, stored, parsed.data as LibraryMeta<K>));
}

/**
 * An image put straight onto a scene (pasted, dropped or uploaded there). It
 * is kept as an illustration outside the library. The file is named after its
 * contents, so the same image used again is stored once.
 */
export async function uploadSceneObject(ctx: Ctx, file: File, name: string | undefined): Promise<Illustration> {
  const hash = createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex");
  const mine = await ctx.repo.listLibraryAssets("illustration");
  const same = mine.find((i) => i.storagePath.includes(`/${hash}.`));
  if (same) return same;
  if (mine.filter((i) => !isInLibrary(i)).length >= MAX_SCENE_OBJECTS) {
    throw new UserFacingError("You have reached the limit for images placed on scenes. Delete some you no longer use under Assets, Illustrations.");
  }
  const meta = libraryMetaSchema.illustration.parse({ name: (name ?? file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ")).trim().slice(0, 80) || "Object", tags: [SCENE_ONLY_TAG] });
  const stored = await storeImage(ctx.user, LIBRARY_BUCKET, LIBRARY_FOLDER.illustration, file, hash);
  return withRollback(LIBRARY_BUCKET, stored, () => ctx.repo.addLibraryAsset("illustration", stored, meta));
}

/** Adds an image from a scene to the reusable library. It stays on its scenes. */
export async function saveObjectToLibrary(ctx: Ctx, id: string) {
  const mine = await ctx.repo.listLibraryAssets("illustration");
  const object = mine.find((i) => i.id === id);
  if (!object) throw new NotFoundError("Illustration");
  if (isInLibrary(object)) return;
  if (mine.filter(isInLibrary).length >= MAX_LIBRARY_ASSETS) throw new UserFacingError(`You can keep up to ${MAX_LIBRARY_ASSETS} illustrations. Delete some to make room.`);
  await ctx.repo.updateLibraryAsset("illustration", id, { tags: object.tags.filter((t) => t !== SCENE_ONLY_TAG) });
}

export async function replaceLibraryAsset(ctx: Ctx, kind: LibraryKind, id: string, file: File) {
  if (!(await ctx.repo.getLibraryAsset(kind, id))) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
  const stored = await storeImage(ctx.user, LIBRARY_BUCKET, LIBRARY_FOLDER[kind], file);
  const previous = await withRollback(LIBRARY_BUCKET, stored, () => ctx.repo.replaceLibraryAssetFile(kind, id, stored));
  await removeStoredImage(LIBRARY_BUCKET, previous);
}

export async function deleteLibraryAsset(ctx: Ctx, kind: LibraryKind, id: string) {
  const asset = await ctx.repo.getLibraryAsset(kind, id);
  if (!asset) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
  await ctx.repo.deleteLibraryAsset(kind, id);
  await removeStoredImage(LIBRARY_BUCKET, asset);
}

// ---------------------------------------------------------------------------
// Copies (character duplication)
// ---------------------------------------------------------------------------
export async function copyCharacterImages(ctx: Ctx, from: CharacterImage[], toCharacterId: string) {
  const storage = getFileStorage();
  for (const img of from) {
    const original = await storage.get("character-images", img.storagePath);
    if (!original) continue;
    const id = crypto.randomUUID();
    const ext = img.storagePath.split(".").pop() ?? "png";
    const key = `${ctx.user.id}/${toCharacterId}/${id}.${ext}`;
    await storage.put("character-images", key, original.bytes, original.contentType);
    let thumbKey: string | null = null;
    if (img.thumbnailPath) {
      const thumb = await storage.get("character-images", img.thumbnailPath);
      if (thumb) {
        thumbKey = `${ctx.user.id}/${toCharacterId}/${id}.thumb.webp`;
        await storage.put("character-images", thumbKey, thumb.bytes, "image/webp");
      }
    }
    const stored: StoredImageFile = { ...img, storagePath: key, thumbnailPath: thumbKey };
    const { category, label, description, expression, pose, outfit, tags, extractedDescription } = img;
    const copy = await withRollback("character-images", stored, () =>
      ctx.repo.addCharacterImage(toCharacterId, stored, { category, label, description, expression, pose, outfit, tags, extractedDescription }),
    );
    if (img.isPrimary && !copy.isPrimary) await ctx.repo.setPrimaryImage(toCharacterId, copy.id);
  }
}
