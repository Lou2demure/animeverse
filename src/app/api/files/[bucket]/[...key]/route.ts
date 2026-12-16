import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { BUCKETS, assertOwnedKey, getFileStorage, type Bucket } from "@/lib/storage";

/** Serves the signed-in user's own files (private buckets). */
export async function GET(_req: Request, ctx: RouteContext<"/api/files/[bucket]/[...key]">) {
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

  const file = await getFileStorage().get(bucket as Bucket, objectKey);
  if (!file) return NextResponse.json({ error: "not found" }, { status: 404 });
  return new NextResponse(Buffer.from(file.bytes), {
    headers: {
      "content-type": file.contentType,
      // Every upload (and every replacement) gets a new random key, so a
      // given URL never changes content and can be cached for a long time.
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
