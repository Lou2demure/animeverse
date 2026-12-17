import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/data/repository";
import { uploadAudio } from "@/lib/services/audio";
import { toActionError } from "@/lib/utils/action-result";
import { SlidingWindowLimiter } from "@/lib/ai/rate-limit";

/**
 * Audio upload through the server (multipart/form-data), used where storage is
 * local disk (demo mode). On Supabase the browser uploads straight to storage
 * instead (see lib/audio/actions.ts), because music is often bigger than a
 * serverless request body.
 *   file        the sound file
 *   meta        optional JSON: name / category / tags
 *   durationMs  optional, measured by the browser
 *   replaceId   optional: replace this sound's file, keeping its details
 */
const fieldsSchema = z.object({
  meta: z.string().max(10_000).optional(),
  durationMs: z.coerce.number().optional(),
  replaceId: z.uuid().optional(),
});

const uploadLimiter = new SlidingWindowLimiter(60, 60_000);

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const gate = uploadLimiter.take(session.user.id);
  if (!gate.allowed) {
    return NextResponse.json({ ok: false, error: `Too many uploads at once. Try again in ${Math.ceil(gate.retryAfterMs / 1000)}s.` }, { status: 429 });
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
  const fields = fieldsSchema.safeParse({ meta: str("meta"), durationMs: str("durationMs"), replaceId: str("replaceId") });
  if (!fields.success) return NextResponse.json({ ok: false, error: "Invalid upload." }, { status: 400 });
  let meta: Record<string, unknown> = {};
  if (fields.data.meta) {
    try {
      const parsed = JSON.parse(fields.data.meta);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) meta = parsed;
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid sound details." }, { status: 400 });
    }
  }
  try {
    const result = await uploadAudio(session, file, meta, { durationMs: fields.data.durationMs ?? null, replaceId: fields.data.replaceId });
    revalidatePath("/assets");
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(toActionError(err, "uploadAudio"), { status: err instanceof NotFoundError ? 404 : 400 });
  }
}
