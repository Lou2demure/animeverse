"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { toActionError, type ActionResult } from "@/lib/utils/action-result";

/** Deletes an old AI story, when its owner asks. Its recordings stay. */
export async function deleteStoryAction(storyId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!z.uuid().safeParse(storyId).success) return { ok: false, error: "Invalid story." };
  try {
    await session.repo.deleteStory(storyId);
  } catch (err) {
    return toActionError(err, "deleteStory");
  }
  revalidatePath("/stories");
  revalidatePath("/home");
  return { ok: true };
}
