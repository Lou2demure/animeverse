import { beginAudioUploadAction, finishAudioUploadAction } from "@/lib/audio/actions";
import { AUDIO_FORMATS_TEXT, MAX_AUDIO_BYTES, MAX_VOICE_BYTES, type AudioAsset, type AudioMeta } from "@/lib/audio/schemas";
import { formatBytes } from "@/lib/utils/format";

/**
 * Browser-side audio upload. One flow for both storage back ends:
 *   1. hash the file and measure its length (in the browser, nothing sent yet)
 *   2. ask the server: it checks size, quota and duplicates, and on Supabase
 *      returns a one-time link to upload straight into the private bucket
 *   3. upload (direct to storage, or through /api/audio/upload in demo mode)
 *   4. the server checks the stored file's real type and adds it to the library
 */

export type AudioUploadOutcome = { ok: true; asset: AudioAsset; duplicate: boolean } | { ok: false; error: string };

const EXT_MIME: Record<string, string> = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac" };

export function audioExtension(name: string) {
  return (name.split(".").pop() ?? "").toLowerCase();
}

/** Quick check before anything is read or sent. The server checks the bytes again. */
export function precheckAudio(file: File, opts: { voice?: boolean } = {}): string | null {
  if (file.size === 0) return "That file is empty.";
  const ext = audioExtension(file.name);
  const okType = file.type.startsWith("audio/") || ext in EXT_MIME;
  if (!okType) return `"${file.name}" isn't a sound file. Use ${AUDIO_FORMATS_TEXT}.`;
  if (!(ext in EXT_MIME) && !/^audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave|ogg|mp4|x-m4a|aac)$/.test(file.type)) {
    return `"${file.name}" is a sound format that isn't supported. Use ${AUDIO_FORMATS_TEXT}.`;
  }
  if (opts.voice && file.size > MAX_VOICE_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}, over the ${Math.round(MAX_VOICE_BYTES / 1024 / 1024)} MB limit for voice clips. Voice barks are usually a few seconds long; an MP3 or OGG version is much smaller.`;
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}, over the ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)} MB limit for sound files. An MP3 or OGG version is usually much smaller than WAV.`;
  }
  return null;
}

/** Length of a sound in ms, read by the browser (null if it can't tell within a few seconds). */
export function measureDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = new Audio();
    el.preload = "metadata";
    const done = (ms: number | null) => {
      clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
      resolve(ms);
    };
    const timer = setTimeout(() => done(null), 5000);
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

async function sha256Hex(file: Blob): Promise<string> {
  if (!globalThis.crypto?.subtle) return "";
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function uploadAudioFile(file: File, opts: { meta?: Partial<AudioMeta>; replaceId?: string } = {}): Promise<AudioUploadOutcome> {
  const problem = precheckAudio(file, { voice: opts.meta?.category === "voice" });
  if (problem) return { ok: false, error: problem };
  try {
    const [durationMs, contentHash] = await Promise.all([measureDuration(file), sha256Hex(file)]);
    const begin = await beginAudioUploadAction({ fileName: file.name, size: file.size, contentHash, replaceId: opts.replaceId, meta: opts.meta });
    if (!begin.ok) return begin;
    const next = begin.data.next;
    if (next.mode === "duplicate") return { ok: true, asset: next.asset, duplicate: true };

    if (next.mode === "direct") {
      const type = EXT_MIME[audioExtension(file.name)] ?? file.type;
      const body = new FormData();
      body.append("cacheControl", "31536000");
      body.append("", new File([file], file.name, { type }));
      const put = await fetch(next.url, { method: "PUT", body, headers: { "x-upsert": "false" } });
      if (!put.ok) {
        const msg = put.status === 413 ? "That file is too large for storage." : `Upload failed (${put.status}). Please try again.`;
        return { ok: false, error: msg };
      }
      const finish = await finishAudioUploadAction({ key: next.key, fileName: file.name, meta: opts.meta ?? {}, durationMs, replaceId: opts.replaceId });
      return finish.ok ? { ok: true, asset: finish.data.asset, duplicate: finish.data.duplicate } : finish;
    }

    const form = new FormData();
    form.set("file", file);
    if (opts.meta) form.set("meta", JSON.stringify(opts.meta));
    if (durationMs != null) form.set("durationMs", String(durationMs));
    if (opts.replaceId) form.set("replaceId", opts.replaceId);
    const res = await fetch("/api/audio/upload", { method: "POST", body: form });
    const json = await res.json().catch(() => null);
    if (!json) return { ok: false, error: res.status === 413 ? "That file is too large." : `Upload failed (${res.status}).` };
    return json.ok ? { ok: true, asset: json.asset, duplicate: !!json.duplicate } : { ok: false, error: json.error ?? "Upload failed." };
  } catch {
    return { ok: false, error: "Network error. Check your connection and try again." };
  }
}
