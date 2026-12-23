import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { AIOrchestrator, type AIRequestLog } from "@/lib/ai/orchestrator";
import { SlidingWindowLimiter } from "@/lib/ai/rate-limit";
import { MemoryUsageStore } from "@/lib/ai/usage";
import { extractJson, LocalProvider } from "@/lib/ai/providers/local";
import { AIError } from "@/lib/ai/types";
import { availableAIProviders, resetEnvCache, resolvedAIProvider } from "@/lib/config/env";
import { storytellerFor } from "@/lib/ai";
import { userSettingsSchema } from "@/lib/data/types";

const schema = z.object({ reply: z.string(), mood: z.string(), note: z.string().nullable() });
const config = { model: "ignored", effort: "low" as const, maxTokens: 500 };

function fakeOllama(reply: object | string, status = 200) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    return new Response(typeof reply === "string" ? reply : JSON.stringify(reply), { status });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function provider(fetchImpl: typeof fetch, apiKey?: string) {
  return new LocalProvider({ baseUrl: "http://localhost:11434/", model: "qwen3:8b", contextTokens: 16384, apiKey, fetchImpl });
}

describe("LocalProvider (Ollama)", () => {
  it("sends the schema as Ollama's format and reads the JSON reply", async () => {
    const { calls, fetchImpl } = fakeOllama({
      model: "qwen3:8b",
      message: { content: '{"reply":"Hi","mood":"warm"}' },
      done_reason: "stop",
      prompt_eval_count: 120,
      eval_count: 15,
    });
    const r = await provider(fetchImpl).generateStructured({
      task: "analyze_reference_image",
      system: "sys",
      messages: [{ role: "user", content: "hello" }],
      schema,
      config,
    });
    expect(calls[0].url).toBe("http://localhost:11434/api/chat");
    expect(calls[0].body.model).toBe("qwen3:8b");
    expect(calls[0].body.stream).toBe(false);
    expect(calls[0].body.think).toBe(false);
    expect(calls[0].body.format).toMatchObject({ type: "object" });
    expect(calls[0].body.options).toEqual({ num_ctx: 16384, num_predict: 500 });
    // A left-out nullable field is filled with null.
    expect(r.output).toEqual({ reply: "Hi", mood: "warm", note: null });
    expect(r.usage).toEqual({ inputTokens: 120, outputTokens: 15, cacheReadTokens: 0 });
  });

  it("uses plain JSON mode with the schema in the prompt for large (tool mode) schemas", async () => {
    const { calls, fetchImpl } = fakeOllama({ message: { content: '```json\n{"reply":"a","mood":"b","note":null}\n```' } });
    const r = await provider(fetchImpl, "secret").generateStructured({
      task: "analyze_reference_image",
      system: "Tell the story.",
      messages: [{ role: "user", content: [{ type: "text", text: "go" }, { type: "image", mediaType: "image/png", base64: "AAAA" }] }],
      schema,
      config,
      outputMode: "tool",
    });
    expect(calls[0].body.format).toBe("json");
    const msgs = calls[0].body.messages as { role: string; content: string; images?: string[] }[];
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain('"reply"');
    expect(msgs[1]).toEqual({ role: "user", content: "go", images: ["AAAA"] });
    expect(calls[0].headers.authorization).toBe("Bearer secret");
    expect(r.output).toEqual({ reply: "a", mood: "b", note: null });
  });

  it("explains a missing model and an unreachable server", async () => {
    const missing = fakeOllama({ error: 'model "qwen3:8b" not found, try pulling it first' }, 404);
    await expect(
      provider(missing.fetchImpl).generateStructured({ task: "analyze_reference_image", system: "", messages: [], schema, config }),
    ).rejects.toThrow(/ollama pull qwen3:8b/);

    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expect(
      provider(down).generateStructured({ task: "analyze_reference_image", system: "", messages: [], schema, config }),
    ).rejects.toThrow(/Is Ollama running/);
  });

  it("flags a non-JSON reply as retryable invalid output", async () => {
    const { fetchImpl } = fakeOllama({ message: { content: "Sorry, I can't do JSON." } });
    const err = await provider(fetchImpl)
      .generateStructured({ task: "analyze_reference_image", system: "", messages: [], schema, config })
      .catch((e) => e);
    expect(err).toBeInstanceOf(AIError);
    expect(err.code).toBe("invalid_output");
    expect(err.retryable).toBe(true);
  });

  it("extracts JSON from chatter around it", () => {
    expect(extractJson('Here you go: {"a":1} enjoy')).toEqual({ a: 1 });
    expect(extractJson("nope")).toBeUndefined();
  });
});

describe("orchestrator with a free local model", () => {
  it("logs the local model name and skips the daily cost limit", async () => {
    const { fetchImpl } = fakeOllama({ message: { content: '{"reply":"Hi","mood":"warm","note":null}' } });
    const logs: AIRequestLog[] = [];
    const usage = new MemoryUsageStore();
    const ai = new AIOrchestrator({
      provider: provider(fetchImpl),
      limiter: new SlidingWindowLimiter(100, 60_000),
      usage,
      dailyLimit: 1,
      logger: (e) => {
        logs.push(e);
        usage.record(e);
      },
    });
    for (let i = 0; i < 3; i++) {
      await ai.run({ task: "analyze_reference_image", system: "s", messages: [{ role: "user", content: "x" }], schema }, { userId: "u1" });
    }
    expect(logs.map((l) => l.status)).toEqual(["ok", "ok", "ok"]);
    expect(logs[0].provider).toBe("local");
    expect(logs[0].model).toBe("qwen3:8b");
    // Local calls don't count toward the paid daily limit.
    expect(await usage.countSince("u1", 60_000)).toBe(0);
  });
});

describe("storyteller choice", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetEnvCache();
  });

  it("defaults to the local model when it is the only one set up", () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.AI_PROVIDER;
    process.env.LOCAL_AI_MODEL = "qwen3:8b";
    resetEnvCache();
    expect(resolvedAIProvider()).toBe("local");
    expect(availableAIProviders()).toEqual({ anthropic: false, local: true, byok: false, mock: true });
  });

  it("follows the player's setting, else the server default", () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    process.env.LOCAL_AI_MODEL = "qwen3:8b";
    delete process.env.AI_PROVIDER;
    resetEnvCache();
    expect(storytellerFor({ storyteller: "local" })).toBe("local");
    expect(storytellerFor({ storyteller: "claude" })).toBe("anthropic");
    expect(storytellerFor({ storyteller: "default" })).toBe("anthropic");
    expect(storytellerFor(null)).toBe("anthropic");
  });

  it("old saved settings without a storyteller still parse", () => {
    expect(userSettingsSchema.parse({ theme: "light" }).storyteller).toBe("default");
  });
});
