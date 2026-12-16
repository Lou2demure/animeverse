import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fillMissingNulls } from "@/lib/ai/fill-nulls";
import { turnOutputSchema } from "@/lib/story/narrate";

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

  it("repairs a turn whose narration beat omits expression", () => {
    const turn = {
      beats: [{ kind: "narration", speaker: null, text: "Petals fall." }],
      visual: { location: null, background: null, characters: [], illustration: null },
      choices: [{ text: "Wave" }, { text: "Leave" }],
      state: {
        relationshipChanges: [], npcRelationshipChanges: [], memories: [], event: null, knowledge: [], flags: [],
        scheduleConsequences: [], firedConsequences: [], entering: [], leaving: [], agendas: [], moods: [], summary: null, ending: null, chapterEnd: null,
      },
    };
    expect(turnOutputSchema.safeParse(turn).success).toBe(false);
    expect(turnOutputSchema.safeParse(fillMissingNulls(turnOutputSchema, turn)).success).toBe(true);
  });
});
