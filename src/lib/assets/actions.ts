"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { assetPackInputSchema, libraryMetaSchema, type LibraryKind } from "@/lib/data/schemas";
import { deleteLibraryAsset, saveObjectToLibrary } from "@/lib/services/assets";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";

const id = z.uuid();
const kindSchema = z.enum(["background", "illustration"]);

function revalidateAssets() {
  revalidatePath("/assets");
}

export async function updateLibraryAssetAction(kind: LibraryKind, assetId: string, meta: unknown): Promise<ActionResult> {
  const session = await requireSession();
  if (!kindSchema.safeParse(kind).success || !id.safeParse(assetId).success) return { ok: false, error: "Invalid asset." };
  const parsed = (libraryMetaSchema[kind] as typeof libraryMetaSchema.background).partial().safeParse(meta);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid details." };
  try {
    await session.repo.updateLibraryAsset(kind, assetId, parsed.data);
    revalidateAssets();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "updateLibraryAsset");
  }
}

export async function deleteLibraryAssetAction(kind: LibraryKind, assetId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!kindSchema.safeParse(kind).success || !id.safeParse(assetId).success) return { ok: false, error: "Invalid asset." };
  try {
    await deleteLibraryAsset(session, kind, assetId);
    revalidateAssets();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "deleteLibraryAsset");
  }
}

/** Keeps an image that was put on a scene in the reusable library too. */
export async function saveObjectToLibraryAction(assetId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(assetId).success) return { ok: false, error: "Invalid asset." };
  try {
    await saveObjectToLibrary(session, assetId);
    revalidateAssets();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "saveObjectToLibrary");
  }
}

// ---------------------------------------------------------------------------
// Asset packs
// ---------------------------------------------------------------------------
export async function savePackAction(packId: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  const session = await requireSession();
  if (packId !== null && !id.safeParse(packId).success) return { ok: false, error: "Invalid pack." };
  const parsed = assetPackInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid pack." };
  try {
    const saved = await session.repo.saveAssetPack(packId, parsed.data);
    revalidatePath("/assets");
    return { ok: true, data: { id: saved } };
  } catch (err) {
    return toActionError(err, "savePack");
  }
}

export async function deletePackAction(packId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(packId).success) return { ok: false, error: "Invalid pack." };
  try {
    await session.repo.deleteAssetPack(packId);
    revalidatePath("/assets");
    return { ok: true };
  } catch (err) {
    return toActionError(err, "deletePack");
  }
}
