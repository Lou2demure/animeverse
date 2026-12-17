import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDemoMode } from "@/lib/config/env";
import { demoDataDir } from "@/lib/data/demo-repository";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type Bucket = "character-images" | "scene-assets" | "audio-assets";
export const BUCKETS: Bucket[] = ["character-images", "scene-assets", "audio-assets"];

/**
 * File storage. Object keys always start with the owner's user id
 * (`<uid>/...`), which is what the Supabase storage policies check.
 */
export interface FileStorage {
  put(bucket: Bucket, key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(bucket: Bucket, key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  remove(bucket: Bucket, keys: string[]): Promise<void>;
  /**
   * A short-lived URL the browser can read the file from directly (Supabase
   * only). Large files such as music are served this way so they never pass
   * through a serverless function (4.5 MB response limit on Vercel) and get
   * proper range requests. null: serve the bytes from our own route.
   */
  readUrl(bucket: Bucket, key: string, ttlSeconds: number): Promise<string | null>;
  /**
   * Lets the browser upload one file straight to storage (Supabase only), so
   * files bigger than a serverless request body (4.5 MB on Vercel) can be
   * uploaded. null: upload through our own route instead.
   */
  directUpload(bucket: Bucket, key: string): Promise<{ url: string } | null>;
}

const SAFE_KEY = /^[a-zA-Z0-9-]{8,64}(\/[a-zA-Z0-9._-]{1,128}){1,4}$/;

export function assertOwnedKey(userId: string, key: string) {
  if (!SAFE_KEY.test(key) || key.includes("..") || !key.startsWith(`${userId}/`)) {
    throw new Error("Invalid storage key");
  }
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};

/** DEMO MODE: files on local disk next to the demo data store. */
class LocalFileStorage implements FileStorage {
  private root = path.join(demoDataDir(), "files");

  private file(bucket: Bucket, key: string) {
    return path.join(this.root, bucket, key);
  }

  async put(bucket: Bucket, key: string, bytes: Uint8Array) {
    const f = this.file(bucket, key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, bytes);
  }

  async get(bucket: Bucket, key: string) {
    try {
      const bytes = await fs.readFile(this.file(bucket, key));
      return { bytes: new Uint8Array(bytes), contentType: MIME_BY_EXT[path.extname(key).toLowerCase()] ?? "application/octet-stream" };
    } catch {
      return null;
    }
  }

  async remove(bucket: Bucket, keys: string[]) {
    await Promise.all(keys.map((k) => fs.rm(this.file(bucket, k), { force: true })));
  }

  async readUrl() {
    return null;
  }

  async directUpload() {
    return null;
  }
}

/** Supabase Storage with the user's session (storage RLS applies). */
class SupabaseFileStorage implements FileStorage {
  async put(bucket: Bucket, key: string, bytes: Uint8Array, contentType: string) {
    const db = await createSupabaseServerClient();
    const { error } = await db.storage.from(bucket).upload(key, bytes, { contentType, upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
  }

  async get(bucket: Bucket, key: string) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.storage.from(bucket).download(key);
    if (error || !data) return null;
    return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type };
  }

  async remove(bucket: Bucket, keys: string[]) {
    const db = await createSupabaseServerClient();
    const { error } = await db.storage.from(bucket).remove(keys);
    if (error) throw new Error(`Delete failed: ${error.message}`);
  }

  async readUrl(bucket: Bucket, key: string, ttlSeconds: number) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.storage.from(bucket).createSignedUrl(key, ttlSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async directUpload(bucket: Bucket, key: string) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.storage.from(bucket).createSignedUploadUrl(key);
    if (error || !data) throw new Error(`Upload could not be prepared: ${error?.message ?? "unknown error"}`);
    return { url: data.signedUrl };
  }
}

export function getFileStorage(): FileStorage {
  return isDemoMode() ? new LocalFileStorage() : new SupabaseFileStorage();
}
