import "server-only";
import { getAI } from "@/lib/ai";
import { ANALYZE_REFERENCE_SYSTEM, analyzeReferenceMessages, referenceAnalysisSchema, type ReferenceAnalysis } from "@/lib/ai/tasks";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_CHARACTER, imageMetaSchema, type CharacterImage, type ImageMeta } from "@/lib/data/schemas";
import type { AppUser } from "@/lib/data/types";
import { getFileStorage } from "@/lib/storage";
import { sniffImage } from "@/lib/utils/image-sniff";

/**
 * Character operations that touch both the database and file storage.
 * Order of operations keeps storage and DB consistent on failure:
 * upload → insert row (remove file if insert fails); delete row → remove file.
 */
type Ctx = { user: AppUser; repo: DataRepository };

export class UserFacingError extends Error {}

export async function uploadCharacterImage(ctx: Ctx, characterId: string, file: File, meta: Partial<ImageMeta>): Promise<CharacterImage> {
  const character = await ctx.repo.getCharacter(characterId);
  if (!character) throw new NotFoundError("Character");
  if (character.images.length >= MAX_IMAGES_PER_CHARACTER) {
    throw new UserFacingError(`A character can have up to ${MAX_IMAGES_PER_CHARACTER} reference images.`);
  }
  if (file.size === 0) throw new UserFacingError("That file is empty.");
  if (file.size > MAX_IMAGE_BYTES) throw new UserFacingError("Images must be 10 MB or smaller.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) throw new UserFacingError("Only PNG, JPEG, WebP and GIF images are supported.");

  const parsedMeta = imageMetaSchema.parse({
    category: meta.category ?? (character.images.length === 0 ? "main" : "other"),
    label: meta.label ?? file.name.replace(/\.[^.]+$/, "").slice(0, 80),
    description: meta.description ?? "",
  });

  const key = `${ctx.user.id}/${characterId}/${crypto.randomUUID()}.${kind.ext}`;
  const storage = getFileStorage();
  await storage.put("character-images", key, bytes, kind.mime);
  try {
    return await ctx.repo.addCharacterImage(characterId, key, parsedMeta);
  } catch (err) {
    await storage.remove("character-images", [key]).catch(() => undefined);
    throw err;
  }
}

export async function deleteCharacterImage(ctx: Ctx, characterId: string, imageId: string) {
  const character = await ctx.repo.getCharacter(characterId);
  const image = character?.images.find((i) => i.id === imageId);
  if (!image) throw new NotFoundError("Image");
  await ctx.repo.deleteCharacterImage(characterId, imageId);
  await getFileStorage().remove("character-images", [image.storagePath]).catch((e) => console.error("[storage] orphaned file", e));
}

export async function deleteCharacter(ctx: Ctx, characterId: string) {
  const character = await ctx.repo.getCharacter(characterId);
  if (!character) throw new NotFoundError("Character");
  await ctx.repo.deleteCharacter(characterId);
  const keys = character.images.map((i) => i.storagePath);
  if (keys.length) {
    await getFileStorage().remove("character-images", keys).catch((e) => console.error("[storage] orphaned files", e));
  }
}

/** Duplicates data and copies every reference image to the new character. */
export async function duplicateCharacter(ctx: Ctx, characterId: string) {
  const source = await ctx.repo.getCharacter(characterId);
  if (!source) throw new NotFoundError("Character");
  const newId = await ctx.repo.duplicateCharacter(characterId);
  const storage = getFileStorage();
  for (const img of source.images) {
    const file = await storage.get("character-images", img.storagePath);
    if (!file) continue;
    const ext = img.storagePath.split(".").pop() ?? "png";
    const key = `${ctx.user.id}/${newId}/${crypto.randomUUID()}.${ext}`;
    await storage.put("character-images", key, file.bytes, file.contentType);
    const copy = await ctx.repo.addCharacterImage(newId, key, {
      category: img.category,
      label: img.label,
      description: img.description,
      extractedDescription: img.extractedDescription,
    });
    if (img.isPrimary && !copy.isPrimary) await ctx.repo.setPrimaryImage(newId, copy.id);
  }
  return newId;
}

/**
 * Runs image understanding on one reference image. Stores the description on
 * the image (extracted_description) only. It never edits the user's own
 * appearance text; the traits are returned for the user to apply or ignore.
 */
export async function analyzeCharacterImage(ctx: Ctx, characterId: string, imageId: string): Promise<{ analysis: ReferenceAnalysis; isMock: boolean }> {
  const character = await ctx.repo.getCharacter(characterId);
  const image = character?.images.find((i) => i.id === imageId);
  if (!character || !image) throw new NotFoundError("Image");
  const file = await getFileStorage().get("character-images", image.storagePath);
  if (!file) throw new NotFoundError("Image file");
  const kind = sniffImage(file.bytes);
  if (!kind) throw new UserFacingError("This image format can't be analysed.");

  const result = await getAI().run(
    {
      task: "analyze_reference_image",
      system: ANALYZE_REFERENCE_SYSTEM,
      messages: analyzeReferenceMessages(
        { type: "image", mediaType: kind.mime, base64: Buffer.from(file.bytes).toString("base64") },
        { characterName: character.name, category: image.category, userNote: image.description },
      ),
      schema: referenceAnalysisSchema,
    },
    { userId: ctx.user.id },
  );
  await ctx.repo.updateCharacterImage(characterId, imageId, { extractedDescription: result.data.description });
  return { analysis: result.data, isMock: result.isMock };
}
