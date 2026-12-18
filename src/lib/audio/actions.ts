"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { audioMetaPatchSchema, audioSettingsSchema, isLibrarySound, type AudioAsset, type AudioSettings } from "@/lib/audio/schemas";
import { beginAudioUpload, deleteAudio, finishAudioUpload, type AudioUploadResult, type BeginAudioUpload } from "@/lib/services/audio";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";

const id = z.uuid();

function revalidateAudio() {
  revalidatePath("/assets");
  revalidatePath("/characters", "layout");
}

const beginSchema = z.object({
  fileName: z.string().max(300),
  size: z.number().int().min(0),
  contentHash: z.string().max(64),
  replaceId: z.uuid().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

/** Step 1 of an upload: checks size, quota and duplicates, and (on Supabase) returns a one-time direct-upload token. */
export async function beginAudioUploadAction(input: unknown): Promise<ActionResult<{ next: BeginAudioUpload }>> {
  const session = await requireSession();
  const parsed = beginSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  try {
    return { ok: true, data: { next: await beginAudioUpload(session, parsed.data) } };
  } catch (err) {
    return toActionError(err, "beginAudioUpload");
  }
}

const finishSchema = z.object({
  key: z.string().max(300),
  fileName: z.string().max(300),
  meta: z.record(z.string(), z.unknown()).default({}),
  durationMs: z.number().nullable().optional(),
  replaceId: z.uuid().optional(),
});

/** Step 2 of a direct upload: checks the stored file and adds it to the library. */
export async function finishAudioUploadAction(input: unknown): Promise<ActionResult<AudioUploadResult>> {
  const session = await requireSession();
  const parsed = finishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid upload." };
  try {
    const res = await finishAudioUpload(session, parsed.data);
    revalidateAudio();
    return { ok: true, data: res };
  } catch (err) {
    return toActionError(err, "finishAudioUpload");
  }
}

export async function updateAudioAction(assetId: string, meta: unknown): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(assetId).success) return { ok: false, error: "Invalid sound." };
  const parsed = audioMetaPatchSchema.safeParse(meta);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid details." };
  try {
    await session.repo.updateAudioAsset(assetId, parsed.data);
    revalidateAudio();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "updateAudio");
  }
}

export async function deleteAudioAction(assetId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(assetId).success) return { ok: false, error: "Invalid sound." };
  try {
    await deleteAudio(session, assetId);
    revalidateAudio();
    return { ok: true };
  } catch (err) {
    return toActionError(err, "deleteAudio");
  }
}

/** The audio library, for pickers that load it on demand (e.g. interface sound choices). */
export async function listAudioAction(): Promise<ActionResult<AudioAsset[]>> {
  const session = await requireSession();
  try {
    return { ok: true, data: (await session.repo.listAudioAssets()).filter(isLibrarySound) };
  } catch (err) {
    return toActionError(err, "listAudio");
  }
}

/** Saves the player's audio preferences (profiles.settings.audio). Never touches story or scene audio. */
export async function saveAudioSettingsAction(settings: unknown): Promise<ActionResult<AudioSettings>> {
  const { repo } = await requireSession();
  const parsed = audioSettingsSchema.safeParse(settings);
  if (!parsed.success) return { ok: false, error: "Some audio settings were invalid." };
  try {
    const profile = await repo.updateProfile({ settings: { audio: parsed.data } });
    return { ok: true, data: profile.settings.audio };
  } catch (err) {
    return toActionError(err, "saveAudioSettings");
  }
}
