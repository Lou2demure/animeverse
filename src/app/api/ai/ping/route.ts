import { toActionError } from "@/lib/utils/action-result";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { AIError, getAIForPlayer } from "@/lib/ai";

const body = z.object({ message: z.string().trim().min(1).max(200) });
const output = z.object({
  reply: z.string().min(1).max(400),
  mood: z.string().min(1).max(40),
});

const SYSTEM = `You are the narrator of an anime visual novel platform, answering a connectivity check.
Reply in character, warmly and in one or two sentences, and name your current mood in one word.`;

/** Health check for the AI pipeline, used by Settings → "Test AI connection". */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  try {
    const ai = await getAIForPlayer(session.repo);
    const result = await ai.run(
      { task: "ping", system: SYSTEM, messages: [{ role: "user", content: parsed.data.message }], schema: output },
      { userId: session.user.id },
    );
    return NextResponse.json({
      reply: result.data.reply,
      mood: result.data.mood,
      provider: result.provider,
      model: result.model,
      isMock: result.isMock,
    });
  } catch (err) {
    if (err instanceof AIError) {
      const status = err.code === "rate_limited" ? 429 : err.code === "not_configured" ? 503 : 502;
      return NextResponse.json({ error: toActionError(err, "api/ai/ping").error }, { status });
    }
    console.error("[api/ai/ping]", err);
    return NextResponse.json({ error: "Unexpected error" }, { status: 500 });
  }
}
