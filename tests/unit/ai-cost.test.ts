import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { alertText, notifyAlerts } from "@/lib/ai/cost/alerts";
import { MemoryCostGuard } from "@/lib/ai/cost/guard";
import { cacheSavingsOf, costOf, estimateInputTokens, priceFor, worstCaseCost } from "@/lib/ai/cost/prices";
import { decryptCredential, encryptCredential, keyHint, looksLikeAnthropicKey } from "@/lib/ai/credentials";
import { taskConfig } from "@/lib/ai/model-config";
import { AIOrchestrator, type AIRequestLog } from "@/lib/ai/orchestrator";
import { supportsServerFallback } from "@/lib/ai/providers/anthropic";
import { SlidingWindowLimiter } from "@/lib/ai/rate-limit";
import { AIError, type LLMProvider } from "@/lib/ai/types";
import { appEnvironment, platformAnthropicKey, resetEnvCache } from "@/lib/config/env";

const schema = z.object({ reply: z.string() });
const req = { task: "analyze_reference_image" as const, config: { maxTokens: 16000 }, system: "s".repeat(3000), messages: [{ role: "user" as const, content: "hi" }], schema };

function provider(opts: { id?: string; delayMs?: number; usage?: Partial<{ inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>; outputs?: unknown[] } = {}) {
  let calls = 0;
  const p: LLMProvider & { calls: () => number } = {
    id: opts.id ?? "anthropic",
    isMock: false,
    calls: () => calls,
    async generateStructured() {
      const out = opts.outputs?.[calls] ?? { reply: "ok" };
      calls++;
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (out instanceof Error) throw out;
      return {
        output: out,
        model: "claude-opus-5-5",
        usage: { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0, ...opts.usage },
      };
    },
  };
  return p;
}

function orchestrator(guard: MemoryCostGuard, p: LLMProvider, mode?: "platform" | "byok" | "local") {
  const logs: AIRequestLog[] = [];
  const ai = new AIOrchestrator({
    provider: p,
    limiter: new SlidingWindowLimiter(1000, 60_000),
    guard,
    mode,
    logger: (e) => {
      logs.push(e);
    },
  });
  return { ai, logs };
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("pricing", () => {
  it("prices tokens per model, including cache reads and writes", () => {
    const opus = priceFor("anthropic", "claude-opus-5-5");
    expect(costOf(opus, { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0 })).toBe(0.024);
    expect(costOf(opus, { inputTokens: 100, outputTokens: 100, cacheReadTokens: 10_000, cacheWriteTokens: 0 })).toBe(0.0044);
    expect(costOf(opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1_000_000 })).toBe(5);
    expect(cacheSavingsOf(opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 10_000 })).toBe(0.038);
    // A write that is never read back is a loss.
    expect(cacheSavingsOf(opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 1_000_000 })).toBe(-1);
  });

  it("halves batch calls and applies Haiku's long-prompt rate", () => {
    const opus = priceFor("anthropic", "claude-opus-5-5");
    expect(costOf(opus, { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0 }, true)).toBe(0.012);
    const haiku = priceFor("anthropic", "claude-haiku-5-5");
    expect(costOf(haiku, { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 })).toBe(0.5);
    expect(costOf(haiku, { inputTokens: 50_000, outputTokens: 0, cacheReadTokens: 0 })).toBe(0.005);
  });

  it("prices unknown models at the provider's dearest rates, and other providers at zero", () => {
    expect(priceFor("anthropic", "claude-next")?.output).toBe(40);
    expect(priceFor("local", "qwen")).toBeNull();
    expect(costOf(null, { inputTokens: 5, outputTokens: 5, cacheReadTokens: 0 })).toBe(0);
  });

  it("estimates a worst case above the real cost", () => {
    const opus = priceFor("anthropic", "claude-opus-5-5");
    const tokens = estimateInputTokens("x".repeat(3500), [{ role: "user", content: "y".repeat(3500) }]);
    expect(tokens).toBeGreaterThan(2000);
    expect(worstCaseCost(opus, tokens, 16000)).toBeGreaterThan(costOf(opus, { inputTokens: 2000, outputTokens: 16000, cacheReadTokens: 0 }));
  });
});

describe("cost guard + orchestrator", () => {
  it("charges credits from actual usage and logs the cost", async () => {
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 1000 });
    const { ai, logs } = orchestrator(guard, provider());
    const res = await ai.run(req, { userId: "u1" });
    expect(res.costUsd).toBe(0.024);
    expect(res.mode).toBe("platform");
    expect(logs[0]).toMatchObject({ status: "ok", costUsd: 0.024, credits: 24, mode: "platform" });
    const c = await guard.credits("u1");
    expect(c).toMatchObject({ free: 976, held: 0 });
    expect(guard.records[0]).toMatchObject({ costUsd: 0.024, credits: 24, mode: "platform" });
  });

  it("refuses a call whose worst case doesn't fit the player's credits", async () => {
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 10 });
    const p = provider();
    const { ai } = orchestrator(guard, p);
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "rate_limited", message: expect.stringMatching(/Not enough AI credits/) });
    expect(p.calls()).toBe(0);
  });

  it("parallel requests can't spend the same credits twice", async () => {
    // Worst case of one such call ≈ $0.33; 400 credits cover one hold, not two.
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 400, maxConcurrentPerUser: 5 });
    const p = provider({ delayMs: 20 });
    const { ai } = orchestrator(guard, p);
    const results = await Promise.allSettled([ai.run(req, { userId: "u1" }), ai.run(req, { userId: "u1" }), ai.run(req, { userId: "u1" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(p.calls()).toBe(1);
    expect((await guard.credits("u1")).free).toBeGreaterThanOrEqual(0);
  });

  it("limits concurrent requests per player, across tabs and sessions", async () => {
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 100_000, maxConcurrentPerUser: 1, userDailyLimitUsd: 100, userMonthlyLimitUsd: 100, dailyBudgetUsd: 100 });
    const { ai } = orchestrator(guard, provider({ delayMs: 20 }));
    const results = await Promise.allSettled([ai.run(req, { userId: "u1" }), ai.run(req, { userId: "u1" })]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "rate_limited", retryable: true });
  });

  it("enforces the per-minute rate limit in the guard", async () => {
    const guard = new MemoryCostGuard({ rateLimitPerMinute: 2 });
    const { ai } = orchestrator(guard, provider({ id: "local" }), "local");
    await ai.run(req, { userId: "u1" });
    await ai.run(req, { userId: "u1" });
    await expect(ai.run(req, { userId: "u1" })).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("pausing stops hosted AI but not own-key or local AI", async () => {
    const guard = new MemoryCostGuard({ paused: true });
    await expect(orchestrator(guard, provider()).ai.run(req, { userId: "u1" })).rejects.toMatchObject({ message: expect.stringMatching(/paused/) });
    await expect(orchestrator(guard, provider(), "byok").ai.run(req, { userId: "u1" })).resolves.toMatchObject({ mode: "byok", costUsd: 0.024 });
    await expect(orchestrator(guard, provider({ id: "local" }), "local").ai.run(req, { userId: "u1" })).resolves.toMatchObject({ mode: "local", costUsd: 0 });
    // Own-key spend never counts against the platform.
    expect(guard.platformSpend().day.spent).toBe(0);
    expect((await guard.credits("u1")).free).toBe(1000);
  });

  it("stops at the platform's daily budget and alerts once per threshold", async () => {
    const guard = new MemoryCostGuard({ dailyBudgetUsd: 0.4, alertThresholds: [5, 100], freeMonthlyCredits: 100_000, userDailyLimitUsd: 100, userMonthlyLimitUsd: 100 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ai } = orchestrator(guard, provider());
    await ai.run(req, { userId: "u1" });
    await ai.run(req, { userId: "u2" });
    // 0.048 spent; a worst case of ~$0.33 more fits under 0.4 once, then not.
    const third = await ai.run(req, { userId: "u3" }).catch((e: AIError) => e);
    const fourth = await ai.run(req, { userId: "u4" }).catch((e: AIError) => e);
    expect([third, fourth].some((r) => r instanceof AIError && /budget/.test(r.message))).toBe(true);
    const alertCalls = warn.mock.calls.filter((c) => String(c[0]).includes("spending alert"));
    expect(alertCalls).toHaveLength(1);
    warn.mockRestore();
  });

  it("stops at a player's own monthly limit", async () => {
    const guard = new MemoryCostGuard({ userMonthlyLimitUsd: 0.1, freeMonthlyCredits: 100_000 });
    await expect(orchestrator(guard, provider()).ai.run(req, { userId: "u1" })).rejects.toMatchObject({ message: expect.stringMatching(/month/) });
  });

  it("admins skip their own credit limits", async () => {
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 0 });
    guard.admins.add("boss");
    await expect(orchestrator(guard, provider()).ai.run(req, { userId: "boss" })).resolves.toMatchObject({ costUsd: 0.024 });
    expect(guard.platformSpend().day.spent).toBe(0.024);
  });

  it("charges retries and failed calls that the provider billed", async () => {
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 100_000, userDailyLimitUsd: 100, userMonthlyLimitUsd: 100 });
    const billed = new AIError("The model ran out of output tokens.", "invalid_output", true, { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0 });
    const { ai } = orchestrator(guard, provider({ outputs: [billed, { reply: "ok" }] }));
    const res = await ai.run(req, { userId: "u1" });
    expect(res.attempts).toBe(2);
    expect(res.costUsd).toBe(0.048);
    expect(guard.records.map((r) => r.status)).toEqual(["invalid_output", "ok"]);
  });

  it("refuses hosted calls when the guard can't be reached, but lets own-key calls through", async () => {
    const guard = new MemoryCostGuard();
    vi.spyOn(guard, "reserve").mockRejectedValue(new Error("db down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(orchestrator(guard, provider()).ai.run(req, { userId: "u1" })).rejects.toMatchObject({ message: expect.stringMatching(/spending limits/) });
    await expect(orchestrator(guard, provider(), "byok").ai.run(req, { userId: "u1" })).resolves.toBeTruthy();
    err.mockRestore();
  });

  it("caps max_tokens at the admin's limit and follows the admin's model routing", async () => {
    const guard = new MemoryCostGuard({ maxOutputTokens: 3000, modelRouting: { analyze_reference_image: "claude-sonnet-5-5" } });
    const seen: { model: string; maxTokens: number }[] = [];
    const p: LLMProvider = {
      id: "anthropic",
      isMock: false,
      async generateStructured(r) {
        seen.push({ model: r.config.model, maxTokens: r.config.maxTokens });
        return { output: { reply: "x" }, model: r.config.model, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 } };
      },
    };
    await orchestrator(guard, p).ai.run(req, { userId: "u1" });
    expect(seen[0]).toEqual({ model: "claude-sonnet-5-5", maxTokens: 3000 });
  });

  it("expires a reservation the server never settled and charges its estimate", async () => {
    let t = Date.parse("2026-12-17T12:00:00Z");
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 1000 }, () => t);
    const r = await guard.reserve({ userId: "u1", mode: "platform", provider: "anthropic", model: "claude-opus-5-5", task: "analyze_reference_image", sessionId: null, estUsd: 0.1 });
    expect(r.ok).toBe(true);
    expect((await guard.credits("u1")).held).toBe(100);
    t += 11 * 60_000;
    await guard.reserve({ userId: "u1", mode: "platform", provider: "anthropic", model: "claude-opus-5-5", task: "analyze_reference_image", sessionId: null, estUsd: 0.001 });
    expect(await guard.credits("u1")).toMatchObject({ free: 900, held: 1 });
  });

  it("grants the free allowance each month without carrying it over", async () => {
    let t = Date.parse("2026-12-31T23:00:00Z");
    const guard = new MemoryCostGuard({ freeMonthlyCredits: 50 }, () => t);
    guard.adjustCredits("u1", 30);
    expect(await guard.credits("u1")).toMatchObject({ free: 50, paid: 30 });
    t = Date.parse("2027-01-01T01:00:00Z");
    expect(await guard.credits("u1")).toMatchObject({ free: 50, paid: 30 });
    expect(guard.adjustCredits("u1", -999)).toBe(0);
  });
});

describe("model routing and output limits", () => {
  it("uses the main model unless routed elsewhere, and caps the output", () => {
    expect(taskConfig("analyze_reference_image").model).toBe("claude-opus-5-5");
    expect(taskConfig("analyze_reference_image", undefined, { routing: { analyze_reference_image: "claude-sonnet-5-5" } }).model).toBe("claude-sonnet-5-5");
    expect(taskConfig("analyze_reference_image", undefined, { maxOutputTokens: 1000 }).maxTokens).toBe(1000);
    expect(taskConfig("analyze_reference_image", undefined, { maxOutputTokens: 8000 }).maxTokens).toBe(4096);
  });

  it("only asks for server-side refusal fallbacks where the model has them", () => {
    expect(supportsServerFallback("claude-opus-5-5")).toBe(true);
    expect(supportsServerFallback("claude-sonnet-5-5")).toBe(true);
    expect(supportsServerFallback("claude-haiku-5-5")).toBe(false);
  });
});

describe("credentials", () => {
  const secret = "x".repeat(40);
  const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

  it("round-trips a key, bound to its owner", () => {
    const stored = encryptCredential(secret, "u1", "anthropic", key);
    expect(stored).not.toContain("abcdefghij");
    expect(decryptCredential(secret, "u1", "anthropic", stored)).toBe(key);
    expect(() => decryptCredential(secret, "u2", "anthropic", stored)).toThrow();
    expect(() => decryptCredential("y".repeat(40), "u1", "anthropic", stored)).toThrow();
  });

  it("shows only a hint and checks the format", () => {
    expect(keyHint(key)).toBe("sk-ant-…6789");
    expect(looksLikeAnthropicKey(key)).toBe(true);
    expect(looksLikeAnthropicKey("sk-proj-123")).toBe(false);
  });
});

describe("platform credentials per environment", () => {
  it("uses the per-environment key when set", () => {
    vi.stubEnv("APP_ENV", "production");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-shared");
    vi.stubEnv("ANTHROPIC_API_KEY_PRODUCTION", "sk-ant-prod");
    vi.stubEnv("ANTHROPIC_API_KEY_DEVELOPMENT", "sk-ant-dev");
    resetEnvCache();
    expect(appEnvironment()).toBe("production");
    expect(platformAnthropicKey()).toBe("sk-ant-prod");
    vi.stubEnv("APP_ENV", "development");
    resetEnvCache();
    expect(platformAnthropicKey()).toBe("sk-ant-dev");
    vi.stubEnv("APP_ENV", "preview");
    resetEnvCache();
    expect(platformAnthropicKey()).toBe("sk-ant-shared");
  });
});

describe("alerts", () => {
  it("posts each alert to the webhook and words it plainly", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response("ok"));
    await notifyAlerts([{ period: "month", threshold: 80, spentUsd: 16, budgetUsd: 20 }], "https://hooks.example/x", fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(alertText({ period: "day", threshold: 100, spentUsd: 2, budgetUsd: 2 })).toMatch(/reached 100% of today's budget.*refused/);
    warn.mockRestore();
  });
});
