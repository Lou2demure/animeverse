import { z } from "zod";
import { NotFoundError } from "@/lib/data/repository";
import { UserFacingError } from "@/lib/services/characters";
import { AIError } from "@/lib/ai/types";

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

/** Flattens zod issues to "a.b.c" → message (first message per path). */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Maps known errors to friendly messages; logs and hides unknown ones. */
export function toActionError(err: unknown, context: string): { ok: false; error: string } {
  if (err instanceof NotFoundError) return { ok: false, error: `${err.message}. It may have been deleted.` };
  if (err instanceof UserFacingError) return { ok: false, error: err.message };
  if (err instanceof AIError) return { ok: false, error: err.message };
  console.error(`[${context}]`, err);
  return { ok: false, error: "Something went wrong. Please try again." };
}
