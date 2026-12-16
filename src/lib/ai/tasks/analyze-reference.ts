import { z } from "zod";
import { registerMockResponder } from "../providers/mock";
import type { ImagePart } from "../types";

/**
 * analyze_reference_image: describe what is visible in a character reference
 * image. The result is a *suggestion* stored separately from the user's own
 * appearance text; the user decides whether to use or edit it.
 */
export const referenceAnalysisSchema = z.object({
  description: z.string().min(1).max(1500),
  hair: z.string().max(200),
  eyes: z.string().max(200),
  build: z.string().max(200),
  outfit: z.string().max(400),
  accessories: z.string().max(300),
  palette: z.string().max(200),
  confidence: z.enum(["low", "medium", "high"]),
});
export type ReferenceAnalysis = z.infer<typeof referenceAnalysisSchema>;

export const ANALYZE_REFERENCE_SYSTEM = `You help artists keep an anime character visually consistent.
Describe only what is clearly visible in the reference image: hair (colour, length, style), eyes, build and proportions, outfit, accessories, and the main colour palette.
Do not guess personality, age, backstory or anything not visible. If something is not visible, write "not visible".
Write concise, concrete phrases an illustrator could follow. Use "low" confidence if the image is small, cropped or ambiguous.`;

export function analyzeReferenceMessages(image: ImagePart, ctx: { characterName: string; category: string; userNote: string }) {
  return [
    {
      role: "user" as const,
      content: [
        image,
        {
          type: "text" as const,
          text: `Character: ${ctx.characterName}\nImage category: ${ctx.category}\nThe user's note about this image: ${ctx.userNote || "(none)"}\nDescribe the visible traits.`,
        },
      ],
    },
  ];
}

registerMockResponder("analyze_reference_image", (req) => {
  const last = req.messages.at(-1);
  const text =
    typeof last?.content === "string"
      ? last.content
      : (last?.content.find((p) => p.type === "text") as { text: string } | undefined)?.text ?? "";
  const name = /Character: (.*)/.exec(text)?.[1] ?? "the character";
  const note = /about this image: (.*)/.exec(text)?.[1] ?? "";
  return {
    description: `[Demo analysis] A reference image of ${name}. ${note && note !== "(none)" ? `Noted by you: ${note}. ` : ""}Connect an AI provider for a real description of the artwork.`,
    hair: "not analysed in demo mode",
    eyes: "not analysed in demo mode",
    build: "not analysed in demo mode",
    outfit: "not analysed in demo mode",
    accessories: "not analysed in demo mode",
    palette: "not analysed in demo mode",
    confidence: "low",
  };
});
