import "server-only";
import { getAI } from "@/lib/ai";
import { ANALYZE_REFERENCE_SYSTEM, analyzeReferenceMessages, referenceAnalysisSchema, type ReferenceAnalysis } from "@/lib/ai/tasks";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import { characterInputSchema, type CharacterFormInput } from "@/lib/data/schemas";
import type { AppUser } from "@/lib/data/types";
import { getFileStorage } from "@/lib/storage";
import { copyCharacterImages, UserFacingError } from "./assets";
import { removeAudioFiles, voiceFilesOf } from "./audio";
import { sniffImage } from "@/lib/utils/image-sniff";

/** Character operations that touch both the database and file storage. */
type Ctx = { user: AppUser; repo: DataRepository };

export { UserFacingError, uploadCharacterImage, deleteCharacterImage } from "./assets";

/**
 * Saves the character form. Saving writes the whole character, so the older
 * details the form no longer has (personality, background, behaviour,
 * relationship) are carried over from what is stored, never blanked.
 */
export async function saveCharacter(ctx: Ctx, characterId: string | null, input: CharacterFormInput): Promise<string> {
  if (!characterId) return ctx.repo.saveCharacter(null, characterInputSchema.parse(input));
  const stored = await ctx.repo.getCharacter(characterId);
  if (!stored) throw new NotFoundError("Character");
  const { personality, background, behavior, defaultRelationship } = stored;
  return ctx.repo.saveCharacter(characterId, { ...input, personality, background, behavior, defaultRelationship });
}

export async function deleteCharacter(ctx: Ctx, characterId: string) {
  const character = await ctx.repo.getCharacter(characterId);
  if (!character) throw new NotFoundError("Character");
  const voiceFiles = await voiceFilesOf(ctx, characterId);
  await ctx.repo.deleteCharacter(characterId);
  await removeAudioFiles(voiceFiles);
  const keys = character.images.flatMap((i) => [i.storagePath, i.thumbnailPath ?? ""]).filter(Boolean);
  if (keys.length) {
    await getFileStorage().remove("character-images", keys).catch((e) => console.error("[storage] orphaned files", e));
  }
}

/** Duplicates data and copies every image (and thumbnail) to the new character. */
export async function duplicateCharacter(ctx: Ctx, characterId: string) {
  const source = await ctx.repo.getCharacter(characterId);
  if (!source) throw new NotFoundError("Character");
  const newId = await ctx.repo.duplicateCharacter(characterId);
  await copyCharacterImages(ctx, source.images, newId);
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
