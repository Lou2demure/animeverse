import "server-only";
import { createHash } from "node:crypto";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import type { AppUser } from "@/lib/data/types";
import {
  AUDIO_FORMATS_TEXT,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_MS,
  MAX_AUDIO_FILES,
  MAX_AUDIO_TOTAL_BYTES,
  audioMetaSchema,
  audioNameFromFile,
  type AudioAsset,
  type AudioMeta,
  type StoredAudioFile,
} from "@/lib/audio/schemas";
import { assertOwnedKey, getFileStorage } from "@/lib/storage";
import { sniffAudio } from "@/lib/utils/audio-sniff";
import { formatBytes } from "@/lib/utils/format";
import { UserFacingError } from "@/lib/utils/errors";

/**
 * Upload pipeline for the user's own audio (music, interface sounds,
 * environmental sounds). Mirrors the image pipeline in ./assets.ts:
 *
 *   check size and quota → check the real file type by its bytes
 *   → store the file → write the row (the file is removed if that fails)
 *
 * Two ways in:
 *   - server upload: the file comes through /api/audio/upload (demo mode,
 *     where files live on local disk);
 *   - direct upload (Supabase): the browser uploads straight to the private
 *     bucket with a one-time token from `beginDirectUpload`, then
 *     `finishDirectUpload` checks the stored bytes and writes the row. This is
 *     how files bigger than a serverless request (4.5 MB on Vercel) get in.
 *
 * The same file (by sha-256) is never stored twice: the existing asset is
 * returned instead.
 */
type Ctx = { user: AppUser; repo: DataRepository };

const BUCKET = "audio-assets" as const;
const MB = (n: number) => formatBytes(n);
const AUDIO_LIMIT_TEXT = `${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} MB`;

function clampDuration(ms: unknown): number | null {
  const n = typeof ms === "number" ? Math.round(ms) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_AUDIO_DURATION_MS) : null;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function sizeError(size: number): string | null {
  if (size <= 0) return "That file is empty.";
  if (size > MAX_AUDIO_BYTES) {
    return `That file is ${MB(size)}, over the ${AUDIO_LIMIT_TEXT} limit for sound files. Try an MP3 or OGG version, which are much smaller than WAV.`;
  }
  return null;
}

/** Room left in the user's audio quota for a new file of `size` bytes (replacing `replacing` frees its size). */
async function checkQuota(ctx: Ctx, size: number, replacing?: AudioAsset) {
  const all = await ctx.repo.listAudioAssets();
  if (!replacing && all.length >= MAX_AUDIO_FILES) {
    throw new UserFacingError(`You can keep up to ${MAX_AUDIO_FILES} sounds. Delete some you no longer use to make room.`);
  }
  const used = all.reduce((n, a) => n + a.byteSize, 0) - (replacing?.byteSize ?? 0);
  if (used + size > MAX_AUDIO_TOTAL_BYTES) {
    throw new UserFacingError(
      `Your audio library is full (${MB(used)} of ${MB(MAX_AUDIO_TOTAL_BYTES)} used). Delete sounds you no longer use, or upload a smaller file.`,
    );
  }
  return { used };
}

function parseMeta(meta: Partial<AudioMeta>, fileName: string): AudioMeta {
  const parsed = audioMetaSchema.safeParse({ ...meta, name: meta.name?.trim() || audioNameFromFile(fileName) });
  if (!parsed.success) throw new UserFacingError(parsed.error.issues[0]?.message ?? "Check the sound's details and try again.");
  return parsed.data;
}

function checkBytes(bytes: Uint8Array) {
  const kind = sniffAudio(bytes);
  if (!kind) throw new UserFacingError(`That isn't a supported sound file. Use ${AUDIO_FORMATS_TEXT}.`);
  return kind;
}

export type AudioUploadResult = { asset: AudioAsset; duplicate: boolean };

// ---------------------------------------------------------------------------
// Server upload (demo mode, or any file small enough for a request)
// ---------------------------------------------------------------------------
export async function uploadAudio(
  ctx: Ctx,
  file: File,
  meta: Partial<AudioMeta>,
  opts: { durationMs?: number | null; replaceId?: string } = {},
): Promise<AudioUploadResult> {
  const tooBig = sizeError(file.size);
  if (tooBig) throw new UserFacingError(tooBig);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = checkBytes(bytes);
  const hash = sha256(bytes);

  const replacing = opts.replaceId ? await ctx.repo.getAudioAsset(opts.replaceId) : undefined;
  if (opts.replaceId && !replacing) throw new NotFoundError("Sound");
  if (!replacing) {
    const existing = await ctx.repo.findAudioAssetByHash(hash);
    if (existing) return { asset: existing, duplicate: true };
  }
  await checkQuota(ctx, bytes.byteLength, replacing ?? undefined);

  const key = `${ctx.user.id}/audio/${crypto.randomUUID()}.${kind.ext}`;
  await getFileStorage().put(BUCKET, key, bytes, kind.mime);
  const stored: StoredAudioFile = { storagePath: key, contentType: kind.mime, byteSize: bytes.byteLength, durationMs: clampDuration(opts.durationMs), contentHash: hash };
  return { asset: await saveRow(ctx, stored, replacing ?? null, () => parseMeta(meta, file.name)), duplicate: false };
}

async function saveRow(ctx: Ctx, stored: StoredAudioFile, replacing: AudioAsset | null, meta: () => AudioMeta): Promise<AudioAsset> {
  try {
    if (replacing) {
      const previous = await ctx.repo.replaceAudioAssetFile(replacing.id, stored);
      await getFileStorage().remove(BUCKET, [previous.storagePath]).catch((e) => console.error("[audio] orphaned file", e));
      return (await ctx.repo.getAudioAsset(replacing.id))!;
    }
    return await ctx.repo.addAudioAsset(stored, meta());
  } catch (err) {
    await getFileStorage().remove(BUCKET, [stored.storagePath]).catch(() => undefined);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Direct upload (Supabase): begin → browser uploads → finish
// ---------------------------------------------------------------------------
export type BeginAudioUpload =
  | { mode: "server" }
  | { mode: "duplicate"; asset: AudioAsset }
  | { mode: "direct"; key: string; url: string };

export async function beginAudioUpload(
  ctx: Ctx,
  input: { fileName: string; size: number; contentHash: string; replaceId?: string },
): Promise<BeginAudioUpload> {
  const tooBig = sizeError(input.size);
  if (tooBig) throw new UserFacingError(tooBig);
  const replacing = input.replaceId ? await ctx.repo.getAudioAsset(input.replaceId) : undefined;
  if (input.replaceId && !replacing) throw new NotFoundError("Sound");
  if (!replacing && /^[0-9a-f]{64}$/.test(input.contentHash)) {
    const existing = await ctx.repo.findAudioAssetByHash(input.contentHash);
    if (existing) return { mode: "duplicate", asset: existing };
  }
  await checkQuota(ctx, input.size, replacing ?? undefined);
  const ext = (input.fileName.split(".").pop() ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4) || "bin";
  const key = `${ctx.user.id}/audio/${crypto.randomUUID()}.${ext}`;
  const direct = await getFileStorage().directUpload(BUCKET, key);
  if (!direct) return { mode: "server" };
  return { mode: "direct", key, ...direct };
}

export async function finishAudioUpload(
  ctx: Ctx,
  input: { key: string; fileName: string; meta: Partial<AudioMeta>; durationMs?: number | null; replaceId?: string },
): Promise<AudioUploadResult> {
  assertOwnedKey(ctx.user.id, input.key);
  if (!input.key.startsWith(`${ctx.user.id}/audio/`)) throw new UserFacingError("Upload not found. Please try again.");
  const storage = getFileStorage();
  const file = await storage.get(BUCKET, input.key);
  if (!file) throw new UserFacingError("The upload didn't arrive. Check your connection and try again.");
  const drop = () => storage.remove(BUCKET, [input.key]).catch(() => undefined);

  const tooBig = sizeError(file.bytes.byteLength);
  if (tooBig) {
    await drop();
    throw new UserFacingError(tooBig);
  }
  let kind;
  try {
    kind = checkBytes(file.bytes);
  } catch (err) {
    await drop();
    throw err;
  }
  const hash = sha256(file.bytes);
  const replacing = input.replaceId ? await ctx.repo.getAudioAsset(input.replaceId) : undefined;
  if (input.replaceId && !replacing) {
    await drop();
    throw new NotFoundError("Sound");
  }
  if (!replacing) {
    const existing = await ctx.repo.findAudioAssetByHash(hash);
    if (existing) {
      await drop();
      return { asset: existing, duplicate: true };
    }
  }
  try {
    await checkQuota(ctx, file.bytes.byteLength, replacing ?? undefined);
  } catch (err) {
    await drop();
    throw err;
  }
  const stored: StoredAudioFile = { storagePath: input.key, contentType: kind.mime, byteSize: file.bytes.byteLength, durationMs: clampDuration(input.durationMs), contentHash: hash };
  return { asset: await saveRow(ctx, stored, replacing ?? null, () => parseMeta(input.meta, input.fileName)), duplicate: false };
}

// ---------------------------------------------------------------------------
export async function deleteAudio(ctx: Ctx, id: string) {
  const asset = await ctx.repo.getAudioAsset(id);
  if (!asset) throw new NotFoundError("Sound");
  await ctx.repo.deleteAudioAsset(id);
  await getFileStorage().remove(BUCKET, [asset.storagePath]).catch((e) => console.error("[audio] orphaned file", e));
}

export async function audioUsage(ctx: Ctx) {
  const all = await ctx.repo.listAudioAssets();
  return { files: all.length, bytes: all.reduce((n, a) => n + a.byteSize, 0), maxFiles: MAX_AUDIO_FILES, maxBytes: MAX_AUDIO_TOTAL_BYTES };
}
