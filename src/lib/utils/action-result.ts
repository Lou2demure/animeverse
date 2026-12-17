import { z } from "zod";
import { NotFoundError } from "@/lib/data/repository";
import { UserFacingError } from "./errors";
import { AIError } from "@/lib/ai/types";

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

/**
 * Flattens zod issues to "a.b.c" → message (first message per path). Pass the
 * original input to get friendlier "too long" messages that name the entry.
 */
export function fieldErrors(error: z.ZodError, input?: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".");
    if (!(key in out)) out[key] = friendlyMessage(issue, input);
  }
  return out;
}

function friendlyMessage(issue: z.core.$ZodIssue, input: unknown): string {
  if (issue.code !== "too_big") return issue.message;
  const max = Number(issue.maximum);
  if (issue.origin === "array") return `Too many entries. The limit is ${max}.`;
  if (issue.origin !== "string") return issue.message;
  const value = valueAt(input, issue.path);
  const inList = typeof issue.path.at(-1) === "number";
  if (inList) {
    const shown = typeof value === "string" ? `"${value.length > 40 ? `${value.slice(0, 40)}…` : value}"` : "One entry";
    return `${shown} is too long. Each entry can be up to ${max} characters${typeof value === "string" ? ` (this one has ${value.trim().length})` : ""}.`;
  }
  const len = typeof value === "string" ? ` You have ${value.trim().length}.` : "";
  return `Too long. Please keep this to ${max} characters or fewer.${len}`;
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let cur = input;
  for (const k of path) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[k];
  }
  return cur;
}

/** Maps known errors to friendly messages; logs and hides unknown ones. */
export function toActionError(err: unknown, context: string): { ok: false; error: string } {
  if (err instanceof NotFoundError) return { ok: false, error: `${err.message}. It may have been deleted.` };
  if (err instanceof UserFacingError) return { ok: false, error: err.message };
  if (err instanceof AIError) {
    // Our own rate-limit and setup messages are safe to show (they explain
    // credits, budgets and missing keys); provider text is logged, never shown.
    if (err.code === "rate_limited" || err.code === "not_configured") return { ok: false, error: err.message };
    console.error(`[${context}] AI ${err.code}:`, err.message);
    return { ok: false, error: AI_MESSAGES[err.code] };
  }
  console.error(`[${context}]`, err);
  return { ok: false, error: "Something went wrong. Please try again." };
}

const AI_MESSAGES: Record<Exclude<AIError["code"], "rate_limited">, string> = {
  not_configured: "The storyteller isn't set up on this server yet.",
  refused: "The storyteller declined to continue this scene. Try a different action.",
  invalid_output: "The storyteller's reply came back garbled. Please try again.",
  provider_error: "The storyteller is unavailable right now. Please try again in a moment.",
};
