import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { BUCKETS, assertOwnedKey, getFileStorage, type Bucket } from "@/lib/storage";

/** How long a signed link to a private audio file stays valid. */
const AUDIO_LINK_SECONDS = 60 * 60;

/** Serves the signed-in user's own files (private buckets). */
export async function GET(req: Request, ctx: RouteContext<"/api/files/[bucket]/[...key]">) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { bucket, key } = await ctx.params;
  if (!BUCKETS.includes(bucket as Bucket)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const objectKey = key.join("/");
  try {
    assertOwnedKey(session.user.id, objectKey);
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const storage = getFileStorage();
  if (bucket === "audio-assets") {
    // Music can be bigger than a serverless response allows, and players
    // stream it with range requests: on Supabase, send the browser to a
    // short-lived signed link for the file (still private: only after the
    // ownership check above).
    const url = await storage.readUrl("audio-assets", objectKey, AUDIO_LINK_SECONDS);
    if (url) {
      return new NextResponse(null, {
        status: 302,
        headers: { location: url, "cache-control": `private, max-age=${AUDIO_LINK_SECONDS - 300}`, "x-content-type-options": "nosniff" },
      });
    }
  }

  const file = await storage.get(bucket as Bucket, objectKey);
  if (!file) return NextResponse.json({ error: "not found" }, { status: 404 });
  const headers: Record<string, string> = {
    "content-type": file.contentType,
    // Every upload (and every replacement) gets a new random key, so a
    // given URL never changes content and can be cached for a long time.
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "accept-ranges": "bytes",
  };

  // Range requests (audio seeking; Safari needs them to play media at all).
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  const size = file.bytes.byteLength;
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    end = Math.min(end, size - 1);
    if (start > end || start >= size) {
      return new NextResponse(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    }
    start = Math.max(0, start);
    return new NextResponse(Buffer.from(file.bytes.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) },
    });
  }
  return new NextResponse(Buffer.from(file.bytes), { headers: { ...headers, "content-length": String(size) } });
}
