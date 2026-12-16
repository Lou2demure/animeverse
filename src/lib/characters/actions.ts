"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { characterInputSchema, imageMetaSchema, type VisualTraits } from "@/lib/data/schemas";
import * as svc from "@/lib/services/characters";
import { moveCharacterImage } from "@/lib/services/assets";
import { fieldErrors, toActionError, type ActionResult } from "@/lib/utils/action-result";

const id = z.uuid();

function revalidateCharacter(characterId?: string) {
  revalidatePath("/characters");
  revalidatePath("/home");
  revalidatePath("/assets");
  if (characterId) revalidatePath(`/characters/${characterId}`);
}

export async function saveCharacterAction(characterId: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await requireSession();
  if (characterId !== null && !id.safeParse(characterId).success) return { ok: false, error: "Invalid character." };
  const parsed = characterInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error, input) };
  }
  try {
    const savedId = await session.repo.saveCharacter(characterId, parsed.data);
    revalidateCharacter(savedId);
    return { ok: true, data: { id: savedId } };
  } catch (err) {
    return toActionError(err, "saveCharacter");
  }
}

export async function deleteCharacterAction(characterId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success) return { ok: false, error: "Invalid character." };
  try {
    await svc.deleteCharacter(session, characterId);
  } catch (err) {
    return toActionError(err, "deleteCharacter");
  }
  revalidateCharacter();
  revalidatePath("/scenarios");
  redirect("/characters");
}

export async function duplicateCharacterAction(characterId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success) return { ok: false, error: "Invalid character." };
  let newId: string;
  try {
    newId = await svc.duplicateCharacter(session, characterId);
  } catch (err) {
    return toActionError(err, "duplicateCharacter");
  }
  revalidateCharacter();
  redirect(`/characters/${newId}/edit`);
}

export async function updateImageMetaAction(characterId: string, imageId: string, meta: unknown): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success || !id.safeParse(imageId).success) return { ok: false, error: "Invalid image." };
  const parsed = imageMetaSchema.partial().safeParse(meta);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid details." };
  try {
    await session.repo.updateCharacterImage(characterId, imageId, parsed.data);
    revalidateCharacter(characterId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "updateImageMeta");
  }
}

export async function moveImageAction(characterId: string, imageId: string, toCharacterId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (![characterId, imageId, toCharacterId].every((v) => id.safeParse(v).success)) return { ok: false, error: "Invalid image." };
  try {
    await moveCharacterImage(session, characterId, imageId, toCharacterId);
    revalidateCharacter(characterId);
    revalidateCharacter(toCharacterId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "moveImage");
  }
}

export async function setPrimaryImageAction(characterId: string, imageId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success || !id.safeParse(imageId).success) return { ok: false, error: "Invalid image." };
  try {
    await session.repo.setPrimaryImage(characterId, imageId);
    revalidateCharacter(characterId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "setPrimaryImage");
  }
}

export async function deleteImageAction(characterId: string, imageId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success || !id.safeParse(imageId).success) return { ok: false, error: "Invalid image." };
  try {
    await svc.deleteCharacterImage(session, characterId, imageId);
    revalidateCharacter(characterId);
    return { ok: true };
  } catch (err) {
    return toActionError(err, "deleteImage");
  }
}

export async function analyzeImageAction(
  characterId: string,
  imageId: string,
): Promise<ActionResult<{ description: string; traits: VisualTraits; isMock: boolean; confidence: string }>> {
  const session = await requireSession();
  if (!id.safeParse(characterId).success || !id.safeParse(imageId).success) return { ok: false, error: "Invalid image." };
  try {
    const { analysis, isMock } = await svc.analyzeCharacterImage(session, characterId, imageId);
    revalidateCharacter(characterId);
    const { description, confidence, ...rest } = analysis;
    return { ok: true, data: { description, confidence, isMock, traits: { summary: description, ...rest } } };
  } catch (err) {
    return toActionError(err, "analyzeImage");
  }
}
