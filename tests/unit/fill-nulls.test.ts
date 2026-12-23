import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fillMissingNulls } from "@/lib/ai/fill-nulls";

describe("fillMissingNulls", () => {
  const schema = z.object({
    beats: z.array(z.object({ text: z.string(), expression: z.string().nullable() })),
    state: z.object({ event: z.object({ title: z.string() }).nullable(), flags: z.array(z.string()) }),
  });

  it("fills nullable fields the model left out, at any depth", () => {
    const out = fillMissingNulls(schema, { beats: [{ text: "a" }, { text: "b", expression: "happy" }], state: { flags: [] } });
    expect(schema.parse(out)).toEqual({
      beats: [
        { text: "a", expression: null },
        { text: "b", expression: "happy" },
      ],
      state: { event: null, flags: [] },
    });
  });

  it("leaves required fields missing, so validation still catches them", () => {
    const out = fillMissingNulls(schema, { beats: [{ expression: null }], state: { event: null } });
    expect(schema.safeParse(out).success).toBe(false);
  });

  it("passes through values of the wrong shape untouched", () => {
    expect(fillMissingNulls(schema, "nope")).toBe("nope");
    expect(fillMissingNulls(schema, { beats: "x" })).toEqual({ beats: "x", state: undefined });
  });
});
