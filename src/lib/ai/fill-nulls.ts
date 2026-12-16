import { z } from "zod";

/**
 * Fills in `null` for nullable object fields the model left out.
 *
 * In "tool" output mode the schema is not enforced by the API, and the model
 * often omits a field it means to be empty (for example a narration beat's
 * `expression`) instead of writing `null`. Absent and null mean the same
 * thing for these fields, so we fill them before validation rather than pay
 * for a corrective retry. Nothing else is changed.
 */
export function fillMissingNulls(schema: z.ZodType, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) {
    return fillMissingNulls(schema.unwrap() as z.ZodType, value);
  }
  if (schema instanceof z.ZodArray) {
    return Array.isArray(value) ? value.map((v) => fillMissingNulls(schema.element as z.ZodType, v)) : value;
  }
  if (schema instanceof z.ZodObject) {
    if (typeof value !== "object" || Array.isArray(value)) return value;
    const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
    for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
      if (out[key] === undefined) {
        if (field instanceof z.ZodNullable) out[key] = null;
      } else {
        out[key] = fillMissingNulls(field, out[key]);
      }
    }
    return out;
  }
  return value;
}
