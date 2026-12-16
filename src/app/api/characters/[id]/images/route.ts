import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { imageCategorySchema } from "@/lib/data/schemas";
import { uploadCharacterImage } from "@/lib/services/characters";
import { toActionError } from "@/lib/utils/action-result";

/**
 * Upload one reference image (multipart/form-data: file, category?, label?, description?).
 * The client sends one file per request and downsizes large images first, so
 * requests stay under serverless body limits (~4.5 MB on Vercel).
 */
export async function POST(request: Request, ctx: RouteContext<"/api/characters/[id]/images">) {
  const session = await getSession();
  if (!session) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "Upload could not be read." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ ok: false, error: "No file attached." }, { status: 400 });
  const category = imageCategorySchema.safeParse(form.get("category"));

  try {
    const image = await uploadCharacterImage(session, id, file, {
      category: category.success ? category.data : undefined,
      label: typeof form.get("label") === "string" ? (form.get("label") as string) : undefined,
      description: typeof form.get("description") === "string" ? (form.get("description") as string) : undefined,
    });
    revalidatePath(`/characters/${id}`);
    revalidatePath("/characters");
    return NextResponse.json({ ok: true, image });
  } catch (err) {
    const result = toActionError(err, "uploadImage");
    const status = result.error.includes("not found") ? 404 : 400;
    return NextResponse.json(result, { status });
  }
}
