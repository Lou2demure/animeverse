import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/data/repository";
import { uploadCharacterImage, replaceCharacterImage, uploadLibraryAsset, uploadSceneObject, replaceLibraryAsset } from "@/lib/services/assets";
import { uploadStoryThumbnail } from "@/lib/services/story-thumbnails";
import { toActionError } from "@/lib/utils/action-result";
import { SlidingWindowLimiter } from "@/lib/ai/rate-limit";

/**
 * One upload endpoint for every user-uploaded image (multipart/form-data):
 *   file        the image (one per request; the browser downsizes large images
 *               first so requests stay under serverless body limits)
 *   target      "character" | "background" | "illustration" | "object" (put on a scene, outside the library) |
 *               "story" (its thumbnail, set or replaced)
 *   characterId required when target is "character"
 *   storyId     required when target is "story"
 *   replaceId   optional: replace this image's file, keeping its details
 *   meta        optional JSON: category/expression/pose/... or name/category/...
 */
const fieldsSchema = z.object({
  target: z.enum(["character", "background", "illustration", "object", "story"]),
  characterId: z.uuid().optional(),
  storyId: z.uuid().optional(),
  replaceId: z.uuid().optional(),
  meta: z.string().max(10_000).optional(),
});

/** Per-user upload burst limit (per server instance; storage quotas still apply). */
const uploadLimiter = new SlidingWindowLimiter(60, 60_000);

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const gate = uploadLimiter.take(session.user.id);
  if (!gate.allowed) {
    return NextResponse.json(
      { ok: false, error: `Too many uploads at once. Try again in ${Math.ceil(gate.retryAfterMs / 1000)}s.` },
      { status: 429, headers: { "Retry-After": String(Math.ceil(gate.retryAfterMs / 1000)) } },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Upload could not be read." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "No file attached." }, { status: 400 });
  const str = (k: string) => (typeof form.get(k) === "string" && form.get(k) !== "" ? (form.get(k) as string) : undefined);
  const fields = fieldsSchema.safeParse({ target: str("target"), characterId: str("characterId"), storyId: str("storyId"), replaceId: str("replaceId"), meta: str("meta") });
  if (!fields.success) return NextResponse.json({ ok: false, error: "Invalid upload target." }, { status: 400 });
  const { target, characterId, storyId, replaceId } = fields.data;

  let meta: Record<string, unknown> = {};
  if (fields.data.meta) {
    try {
      const parsed = JSON.parse(fields.data.meta);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed;
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid image details." }, { status: 400 });
    }
  }

  try {
    let result: unknown = null;
    if (target === "character") {
      if (!characterId) throw new NotFoundError("Character");
      if (replaceId) await replaceCharacterImage(session, characterId, replaceId, file);
      else result = await uploadCharacterImage(session, characterId, file, meta);
      revalidatePath(`/characters/${characterId}`);
      revalidatePath("/characters");
    } else if (target === "story") {
      if (!storyId) throw new NotFoundError("Story");
      result = { thumbnailPath: await uploadStoryThumbnail(session, storyId, file) };
      revalidatePath("/stories");
      revalidatePath("/home");
    } else if (target === "object") {
      result = await uploadSceneObject(session, file, typeof meta.name === "string" ? meta.name : undefined);
    } else if (replaceId) {
      await replaceLibraryAsset(session, target, replaceId, file);
    } else {
      result = await uploadLibraryAsset(session, target, file, meta);
    }
    revalidatePath("/assets");
    return NextResponse.json({ ok: true, asset: result });
  } catch (err) {
    const status = err instanceof NotFoundError ? 404 : 400;
    return NextResponse.json(toActionError(err, "uploadAsset"), { status });
  }
}
