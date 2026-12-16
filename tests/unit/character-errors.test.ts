import { describe, expect, it } from "vitest";
import { characterInputSchema } from "@/lib/data/schemas";
import { fieldErrors } from "@/lib/utils/action-result";
import { describeErrors, errorForField } from "@/components/characters/character-fields";

function errorsFor(input: unknown) {
  const parsed = characterInputSchema.safeParse(input);
  if (parsed.success) return {};
  return fieldErrors(parsed.error, input);
}

describe("character creator validation", () => {
  it("accepts a long series-name tag (regression: 44-character tag blocked saving)", () => {
    const parsed = characterInputSchema.safeParse({
      name: "Yuki Suou",
      tags: ["Alya Sometimes Hides Her Feelings in Russian"],
      folder: "Alya",
    });
    expect(parsed.success).toBe(true);
  });

  it("points a too-long tag at the Tags field with a plain message", () => {
    const tag = "x".repeat(81);
    const errs = errorsFor({ name: "Yuki", tags: ["ok", tag] });
    expect(Object.keys(errs)).toEqual(["tags.1"]);
    const msg = errorForField("tags", errs);
    expect(msg).toMatch(/too long/);
    expect(msg).toMatch(/up to 80 characters/);
    expect(msg).toMatch(/this one has 81/);
    expect(describeErrors(errs)).toBe(`Tags: ${msg}`);
  });

  it("explains a too-long hook with the limit and current length", () => {
    const errs = errorsFor({ name: "Yuki", tagline: "a".repeat(250) });
    expect(errorForField("tagline", errs)).toBe("Too long. Please keep this to 200 characters or fewer. You have 250.");
    expect(describeErrors(errs)).toMatch(/^One-line hook: /);
  });

  it("summarises several problems, starting with the first on screen", () => {
    const errs = errorsFor({ name: "", tagline: "a".repeat(250) });
    expect(describeErrors(errs)).toMatch(/^Please fix 2 fields, starting with Name: Give your character a name$/);
  });

  it("finds hidden (advanced) field errors too", () => {
    const errs = errorsFor({ name: "Yuki", folder: "f".repeat(61) });
    expect(errorForField("folder", errs)).toMatch(/60 characters/);
    expect(errorForField("name", errs)).toBeUndefined();
  });
});
