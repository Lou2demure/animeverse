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
  MAX_DIALOGUE_AUDIO_FILES,
  DIALOGUE_AUDIO_GRACE_MS,
  MAX_VOICE_BYTES,
  MAX_VOICE_CLIPS_PER_CHARACTER,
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

type Scope = { voice: boolean; dialogue: boolean; characterId: string | null };

/** Library sound, one character's voice clip, or a text block's dialogue audio: decides limits and duplicate checks. */
function scopeOf(meta: Partial<AudioMeta> | undefined, replacing?: AudioAsset | null): Scope {
  if (replacing) return { voice: replacing.category === "voice", dialogue: replacing.category === "dialogue", characterId: replacing.characterId };
  const voice = meta?.category === "voice";
  return { voice, dialogue: meta?.category === "dialogue", characterId: voice ? (meta?.characterId ?? null) : null };
}

function sizeError(size: number, scope?: Scope): string | null {
  if (size <= 0) return "That file is empty.";
  if (scope?.voice && size > MAX_VOICE_BYTES) {
    return `That clip is ${MB(size)}, over the ${Math.round(MAX_VOICE_BYTES / 1024 / 1024)} MB limit for voice clips. Voice barks are usually a few seconds long; an MP3 or OGG version is much smaller.`;
  }
  if (size > MAX_AUDIO_BYTES) {
    return `That file is ${MB(size)}, over the ${AUDIO_LIMIT_TEXT} limit for sound files. Try an MP3 or OGG version, which are much smaller than WAV.`;
  }
  return null;
}

/** A voice clip must belong to one of the user's own characters. */
async function checkCharacter(ctx: Ctx, scope: Scope) {
  if (!scope.voice) return;
  if (!scope.characterId || !(await ctx.repo.getCharacter(scope.characterId))) throw new NotFoundError("Character");
}

/** Room left in the user's audio quota for a new file of `size` bytes (replacing `replacing` frees its size). */
async function checkQuota(ctx: Ctx, size: number, replacing?: AudioAsset, scope?: Scope) {
  const all = await ctx.repo.listAudioAssets();
  if (!replacing && scope?.voice) {
    const clips = all.filter((a) => a.category === "voice" && a.characterId === scope.characterId).length;
    if (clips >= MAX_VOICE_CLIPS_PER_CHARACTER) {
      throw new UserFacingError(`A character can have up to ${MAX_VOICE_CLIPS_PER_CHARACTER} voice clips. Delete some to make room.`);
    }
  } else if (!replacing && scope?.dialogue) {
    if (all.filter((a) => a.category === "dialogue").length >= MAX_DIALOGUE_AUDIO_FILES) {
      throw new UserFacingError(`You can keep up to ${MAX_DIALOGUE_AUDIO_FILES} dialogue recordings. Remove audio from blocks you no longer need; unused files are cleared after a day.`);
    }
  } else if (!replacing && all.filter((a) => a.category !== "voice" && a.category !== "dialogue").length >= MAX_AUDIO_FILES) {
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
  const replacing = opts.replaceId ? await ctx.repo.getAudioAsset(opts.replaceId) : undefined;
  if (opts.replaceId && !replacing) throw new NotFoundError("Sound");
  const scope = scopeOf(meta, replacing);
  const tooBig = sizeError(file.size, scope);
  if (tooBig) throw new UserFacingError(tooBig);
  await checkCharacter(ctx, scope);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = checkBytes(bytes);
  const hash = sha256(bytes);

  if (!replacing) {
    const existing = await ctx.repo.findAudioAssetByHash(hash, scope);
    if (existing) return { asset: existing, duplicate: true };
  }
  await checkQuota(ctx, bytes.byteLength, replacing ?? undefined, scope);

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
  input: { fileName: string; size: number; contentHash: string; replaceId?: string; meta?: Partial<AudioMeta> },
): Promise<BeginAudioUpload> {
  const replacing = input.replaceId ? await ctx.repo.getAudioAsset(input.replaceId) : undefined;
  if (input.replaceId && !replacing) throw new NotFoundError("Sound");
  const scope = scopeOf(input.meta, replacing);
  const tooBig = sizeError(input.size, scope);
  if (tooBig) throw new UserFacingError(tooBig);
  await checkCharacter(ctx, scope);
  if (!replacing && /^[0-9a-f]{64}$/.test(input.contentHash)) {
    const existing = await ctx.repo.findAudioAssetByHash(input.contentHash, scope);
    if (existing) return { mode: "duplicate", asset: existing };
  }
  await checkQuota(ctx, input.size, replacing ?? undefined, scope);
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

  const replacing = input.replaceId ? await ctx.repo.getAudioAsset(input.replaceId) : undefined;
  if (input.replaceId && !replacing) {
    await drop();
    throw new NotFoundError("Sound");
  }
  const scope = scopeOf(input.meta, replacing);
  const tooBig = sizeError(file.bytes.byteLength, scope);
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
  if (!replacing) {
    const existing = await ctx.repo.findAudioAssetByHash(hash, scope);
    if (existing) {
      await drop();
      return { asset: existing, duplicate: true };
    }
  }
  try {
    await checkCharacter(ctx, scope);
    await checkQuota(ctx, file.bytes.byteLength, replacing ?? undefined, scope);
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

/** Library sounds count toward the file limit; every sound (voice clips too) counts toward the storage limit. */
export async function audioUsage(ctx: Ctx) {
  const all = await ctx.repo.listAudioAssets();
  const voice = all.filter((a) => a.category === "voice");
  const dialogue = all.filter((a) => a.category === "dialogue");
  return {
    files: all.length - voice.length - dialogue.length,
    bytes: all.reduce((n, a) => n + a.byteSize, 0),
    voiceClips: voice.length,
    voiceBytes: voice.reduce((n, a) => n + a.byteSize, 0),
    dialogueFiles: dialogue.length,
    dialogueBytes: dialogue.reduce((n, a) => n + a.byteSize, 0),
    maxFiles: MAX_AUDIO_FILES,
    maxBytes: MAX_AUDIO_TOTAL_BYTES,
  };
}

/** Files of a character's voice clips, removed after the character is deleted (the rows go with it). */
export async function voiceFilesOf(ctx: Ctx, characterId: string): Promise<string[]> {
  return (await ctx.repo.listVoiceClips([characterId]).catch(() => [])).map((c) => c.storagePath);
}

export async function removeAudioFiles(keys: string[]) {
  if (keys.length) await getFileStorage().remove(BUCKET, keys).catch((e) => console.error("[audio] orphaned files", e));
}

/**
 * Deletes dialogue audio that no block of any of the user's stories uses
 * any more, once it is older than a day (removing or replacing a block's
 * audio, or deleting a story, keeps the file for undo and for other blocks
 * that share it). Runs when the editor opens and after a story is deleted.
 * Best effort: a failure is logged and nothing else is affected.
 */
export async function pruneDialogueAudio(ctx: Ctx, now = Date.now()): Promise<number> {
  try {
    const files = await ctx.repo.listAudioAssets("dialogue");
    if (!files.length) return 0;
    const used = new Set(await ctx.repo.dialogueAudioInUse());
    const unused = files.filter((a) => !used.has(a.id) && now - Date.parse(a.createdAt) > DIALOGUE_AUDIO_GRACE_MS);
    for (const a of unused) await ctx.repo.deleteAudioAsset(a.id);
    await removeAudioFiles(unused.map((a) => a.storagePath));
    return unused.length;
  } catch (err) {
    console.warn("[audio] dialogue audio cleanup skipped", err);
    return 0;
  }
}
