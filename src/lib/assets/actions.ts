"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { libraryMetaSchema, type LibraryKind } from "@/lib/data/schemas";
import { deleteLibraryAsset } from "@/lib/services/assets";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";

const id = z.uuid();
const kindSchema = z.enum(["background", "illustration"]);

function revalidateAssets() {
  revalidatePath("/assets");
  revalidatePath("/scenarios", "layout");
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

export async function setLocationBackgroundAction(scenarioId: string, locationId: string, backgroundId: string | null): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scenarioId).success || !id.safeParse(locationId).success || (backgroundId !== null && !id.safeParse(backgroundId).success)) {
    return { ok: false, error: "Invalid location." };
  }
  try {
    await session.repo.setLocationBackground(scenarioId, locationId, backgroundId);
    revalidateAssets();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "setLocationBackground");
  }
}
