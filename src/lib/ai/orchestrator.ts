import { z } from "zod";
import { taskConfig } from "./model-config";
import { SlidingWindowLimiter } from "./rate-limit";
import { ONE_DAY_MS, type UsageStore } from "./usage";
import { AIError, type LLMMessage, type LLMProvider, type StructuredRequest, type Usage } from "./types";

export type AIRequestLog = {
  ownerId: string | null;
  sessionId: string | null;
  task: string;
  provider: string;
  model: string | null;
  status: "ok" | "error" | "invalid_output" | "refused" | "rate_limited";
  attempts: number;
  usage: Usage | null;
  latencyMs: number;
  error: string | null;
};

export type AIRequestLogger = (entry: AIRequestLog) => Promise<void> | void;

export type AIResult<T> = {
  data: T;
  usage: Usage;
  model: string;
  provider: string;
  isMock: boolean;
  attempts: number;
};

type Deps = {
  provider: LLMProvider;
  limiter: SlidingWindowLimiter;
  /** Durable usage counts (shared across instances) for the daily quota. */
  usage?: UsageStore;
  dailyLimit?: number;
  logger: AIRequestLogger;
  /** Extra attempts when the model's output fails schema validation. */
  maxValidationRetries?: number;
};

/**
 * Single entry point for every model call. Responsibilities:
 *   - rate limiting per user
 *   - per-task model config
 *   - schema validation of the output (never trust raw model JSON), with a
 *     corrective retry that tells the model what was wrong
 *   - request logging and usage tracking
 * Callers get typed, validated data or an AIError; they decide what to
 * persist. Nothing here writes story state.
 */
export class AIOrchestrator {
  constructor(private readonly deps: Deps) {}

  get providerId() {
    return this.deps.provider.id;
  }

  get isMock() {
    return this.deps.provider.isMock;
  }

  async run<T>(
    req: StructuredRequest<T>,
    ctx: { userId: string | null; sessionId?: string | null },
  ): Promise<AIResult<T>> {
    const { provider, limiter, logger } = this.deps;
    const maxRetries = this.deps.maxValidationRetries ?? 1;
    const config = taskConfig(req.task, req.config);
    if (provider.fixedModel) config.model = provider.fixedModel;
    const started = Date.now();
    const base = {
      ownerId: ctx.userId,
      sessionId: ctx.sessionId ?? null,
      task: req.task,
      provider: provider.id,
      model: provider.isMock ? "mock-narrator" : config.model,
    };

    if (this.deps.usage && this.deps.dailyLimit && ctx.userId && !provider.isFree) {
      let used = 0;
      try {
        used = await this.deps.usage.countSince(ctx.userId, ONE_DAY_MS);
      } catch (err) {
        // Never block play because the usage count couldn't be read; the per-minute limit still applies.
        console.error("[ai] usage count failed", err);
      }
      if (used >= this.deps.dailyLimit) {
        await safeLog(logger, { ...base, status: "rate_limited", attempts: 0, usage: null, latencyMs: 0, error: "daily limit" });
        throw new AIError("You've reached today's limit for AI turns. It resets within 24 hours.", "rate_limited", false);
      }
    }
    const gate = limiter.take(ctx.userId ?? "anonymous");
    if (!gate.allowed) {
      await safeLog(logger, { ...base, status: "rate_limited", attempts: 0, usage: null, latencyMs: 0, error: null });
      throw new AIError(
        `Too many AI requests. Try again in ${Math.ceil(gate.retryAfterMs / 1000)}s.`,
        "rate_limited",
        true,
      );
    }

    const totals: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    let messages: LLMMessage[] = req.messages;
    let lastIssue = "";

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      try {
        const result = await provider.generateStructured({ ...req, messages, config });
        totals.inputTokens += result.usage.inputTokens;
        totals.outputTokens += result.usage.outputTokens;
        totals.cacheReadTokens += result.usage.cacheReadTokens;

        const parsed = req.schema.safeParse(result.output);
        if (parsed.success) {
          await safeLog(logger, {
            ...base,
            model: result.model,
            status: "ok",
            attempts: attempt,
            usage: totals,
            latencyMs: Date.now() - started,
            // Keep why an earlier attempt was rejected: retries cost money.
            error: attempt > 1 ? `retried after: ${lastIssue}`.slice(0, 500) : null,
          });
          return {
            data: parsed.data,
            usage: totals,
            model: result.model,
            provider: provider.id,
            isMock: provider.isMock,
            attempts: attempt,
          };
        }

        lastIssue = z.prettifyError(parsed.error).slice(0, 1500);
        // Corrective retry: show the model its output and what failed.
        messages = [
          ...req.messages,
          { role: "assistant", content: JSON.stringify(result.output ?? null).slice(0, 8000) },
          {
            role: "user",
            content: `Your previous reply did not match the required schema:\n${lastIssue}\nReply again with the corrected result only.`,
          },
        ];
      } catch (err) {
        const aiErr =
          err instanceof AIError ? err : new AIError(err instanceof Error ? err.message : String(err), "provider_error");
        const retryable = aiErr.retryable && aiErr.code === "invalid_output" && attempt <= maxRetries;
        if (!retryable) {
          await safeLog(logger, {
            ...base,
            status: aiErr.code === "refused" ? "refused" : aiErr.code === "rate_limited" ? "rate_limited" : "error",
            attempts: attempt,
            usage: totals,
            latencyMs: Date.now() - started,
            error: aiErr.message.slice(0, 500),
          });
          throw aiErr;
        }
        lastIssue = aiErr.message;
      }
    }

    await safeLog(logger, {
      ...base,
      status: "invalid_output",
      attempts: maxRetries + 1,
      usage: totals,
      latencyMs: Date.now() - started,
      error: lastIssue.slice(0, 500),
    });
    throw new AIError(`AI output failed validation: ${lastIssue.slice(0, 300)}`, "invalid_output");
  }
}

async function safeLog(logger: AIRequestLogger, entry: AIRequestLog) {
  try {
    await logger(entry);
  } catch (err) {
    console.error("[ai] failed to write request log", err);
  }
}
