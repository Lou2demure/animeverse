import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AIOrchestrator, type AIRequestLog } from "@/lib/ai/orchestrator";
import { SlidingWindowLimiter } from "@/lib/ai/rate-limit";
import { MemoryUsageStore } from "@/lib/ai/usage";
import { toActionError } from "@/lib/utils/action-result";
import { MockProvider, registerMockResponder } from "@/lib/ai/providers/mock";
import { AIError, type LLMProvider } from "@/lib/ai/types";

const schema = z.object({ reply: z.string(), mood: z.string() });

function setup(provider: LLMProvider, limit = 10) {
  const logs: AIRequestLog[] = [];
  const ai = new AIOrchestrator({
    provider,
    limiter: new SlidingWindowLimiter(limit, 60_000),
    logger: (e) => {
      logs.push(e);
    },
  });
  return { ai, logs };
}

function scripted(outputs: unknown[]): LLMProvider & { calls: number; lastMessages: unknown } {
  const p = {
    id: "scripted",
    isMock: false,
    calls: 0,
    lastMessages: null as unknown,
    async generateStructured(req: { messages: unknown }) {
      p.lastMessages = req.messages;
      const out = outputs[p.calls++];
      if (out instanceof Error) throw out;
      return { output: out, model: "test-model", usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 } };
    },
  };
  return p;
}

const req = { task: "analyze_reference_image" as const, system: "sys", messages: [{ role: "user" as const, content: "hi" }], schema };

describe("AIOrchestrator", () => {
  it("returns validated data and logs usage", async () => {
    const { ai, logs } = setup(scripted([{ reply: "hello", mood: "calm" }]));
    const res = await ai.run(req, { userId: "u1" });
    expect(res.data).toEqual({ reply: "hello", mood: "calm" });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "ok", attempts: 1, ownerId: "u1", task: "analyze_reference_image" });
    expect(logs[0].usage).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it("retries once with corrective feedback when output fails validation", async () => {
    const provider = scripted([{ reply: 42 }, { reply: "fixed", mood: "ok" }]);
    const { ai, logs } = setup(provider);
    const res = await ai.run(req, { userId: "u1" });
    expect(res.data.reply).toBe("fixed");
    expect(res.attempts).toBe(2);
    const msgs = provider.lastMessages as { role: string; content: string }[];
    expect(msgs.at(-1)?.content).toMatch(/did not match the required schema/);
    expect(logs[0].usage?.inputTokens).toBe(20);
  });

  it("throws invalid_output after exhausting retries and never returns bad data", async () => {
    const { ai, logs } = setup(scripted([{ bad: 1 }, { bad: 2 }]));
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "invalid_output" });
    expect(logs[0].status).toBe("invalid_output");
  });

  it("does not retry refusals", async () => {
    const provider = scripted([new AIError("no", "refused"), { reply: "x", mood: "y" }]);
    const { ai, logs } = setup(provider);
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "refused" });
    expect(provider.calls).toBe(1);
    expect(logs[0].status).toBe("refused");
  });

  it("rate limits per user", async () => {
    const { ai, logs } = setup(scripted(Array(5).fill({ reply: "a", mood: "b" })), 2);
    await ai.run(req, { userId: "u1" });
    await ai.run(req, { userId: "u1" });
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "rate_limited" });
    await expect(ai.run(req, { userId: "u2" })).resolves.toBeTruthy();
    expect(logs.filter((l) => l.status === "rate_limited")).toHaveLength(1);
  });

  it("works end-to-end with the mock provider", async () => {
    registerMockResponder("analyze_reference_image", () => ({ reply: "a demo reply", mood: "calm" }));
    const { ai } = setup(new MockProvider(0));
    const res = await ai.run(req, { userId: "u1" });
    expect(res.isMock).toBe(true);
    expect(res.data.reply).toBe("a demo reply");
  });

  it("mock provider fails clearly for tasks without a responder", async () => {
    const config = { model: "m", effort: "low" as const, maxTokens: 100 };
    await expect(new MockProvider(0).generateStructured({ ...req, task: "something_else" as never, config })).rejects.toMatchObject({
      code: "not_configured",
    });
  });

  it("survives a throwing logger", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = new AIOrchestrator({
      provider: scripted([{ reply: "a", mood: "b" }]),
      limiter: new SlidingWindowLimiter(5, 1000),
      logger: () => {
        throw new Error("db down");
      },
    });
    await expect(ai.run(req, { userId: "u1" })).resolves.toBeTruthy();
    spy.mockRestore();
  });
});

describe("SlidingWindowLimiter", () => {
  it("frees capacity after the window", () => {
    let t = 0;
    const l = new SlidingWindowLimiter(1, 1000, () => t);
    expect(l.take("k").allowed).toBe(true);
    expect(l.take("k")).toMatchObject({ allowed: false, retryAfterMs: 1000 });
    t = 1001;
    expect(l.take("k").allowed).toBe(true);
  });
});

describe("daily quota and usage", () => {
  it("counts model calls (not rate-limited attempts) and blocks at the daily limit", async () => {
    const usage = new MemoryUsageStore();
    const logs: AIRequestLog[] = [];
    const ai = new AIOrchestrator({
      provider: scripted([{ reply: "a", mood: "x" }, { reply: "b", mood: "x" }, { reply: "c", mood: "x" }]),
      limiter: new SlidingWindowLimiter(100, 60_000),
      usage,
      dailyLimit: 2,
      logger: (e) => {
        logs.push(e);
        usage.record(e);
      },
    });
    await ai.run(req, { userId: "u1" });
    await ai.run(req, { userId: "u1" });
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "rate_limited" });
    // another user is unaffected
    await ai.run(req, { userId: "u2" });
    expect(await usage.countSince("u1", 60_000)).toBe(2);
    expect(await usage.summary("u1", new Date(0))).toEqual([{ task: "analyze_reference_image", calls: 2, failures: 0, inputTokens: 20, outputTokens: 10 }]);
  });

  it("never blocks play when the usage count can't be read", async () => {
    const ai = new AIOrchestrator({
      provider: scripted([{ reply: "a", mood: "x" }]),
      limiter: new SlidingWindowLimiter(100, 60_000),
      usage: { countSince: async () => { throw new Error("db down"); }, summary: async () => [] },
      dailyLimit: 1,
      logger: () => {},
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(ai.run(req, { userId: "u1" })).resolves.toMatchObject({ data: { reply: "a" } });
    err.mockRestore();
  });

  it("shows friendly text for provider errors, never the raw message", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(toActionError(new AIError("401 invalid x-api-key sk-ant-…", "provider_error"), "t").error).toMatch(/unavailable/);
    expect(toActionError(new AIError("Try again in 5s.", "rate_limited"), "t").error).toBe("Try again in 5s.");
    err.mockRestore();
  });
});
