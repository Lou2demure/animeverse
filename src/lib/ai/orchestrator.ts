import { z } from "zod";
import { notifyAlerts } from "./cost/alerts";
import type { AccessMode, CostGuard, CostPolicy } from "./cost/guard";
import { estimateInputTokens, priceFor, worstCaseCost } from "./cost/prices";
import { taskConfig } from "./model-config";
import { SlidingWindowLimiter } from "./rate-limit";
import { ONE_DAY_MS, type UsageStore } from "./usage";
import { AIError, type LLMMessage, type LLMProvider, type StructuredRequest, type TaskModelConfig, type Usage } from "./types";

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
  /** Who paid (see AccessMode). */
  mode?: AccessMode;
  /** Provider cost in USD, summed over attempts, when a cost guard priced it. */
  costUsd?: number;
  credits?: number;
};

export type AIRequestLogger = (entry: AIRequestLog) => Promise<void> | void;

export type AIResult<T> = {
  data: T;
  usage: Usage;
  model: string;
  provider: string;
  isMock: boolean;
  attempts: number;
  /** Provider cost in USD (0 for local, demo and unpriced calls). */
  costUsd: number;
  mode: AccessMode;
};

type Deps = {
  provider: LLMProvider;
  limiter: SlidingWindowLimiter;
  /**
   * Budgets, credits, rate and concurrency limits, enforced on the server
   * (in Postgres in live mode). Every attempt reserves its worst-case cost
   * first and settles the real usage after.
   */
  guard?: CostGuard;
  /** Who pays for this orchestrator's calls. Default: "platform" for paid providers. */
  mode?: AccessMode;
  /** Posted to when a spending alert fires. */
  alertWebhookUrl?: string;
  /** Legacy per-call daily quota (used only without a guard). */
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

  get mode(): AccessMode {
    const p = this.deps.provider;
    return this.deps.mode ?? (p.isMock ? "mock" : p.isFree ? "local" : "platform");
  }

  private async policy(): Promise<CostPolicy | null> {
    if (!this.deps.guard) return null;
    try {
      return await this.deps.guard.policy();
    } catch (err) {
      // Platform calls can't run without the policy (it holds the pause
      // switch and output cap); the reservation below refuses them anyway.
      console.error("[ai] couldn't read the AI cost policy", err);
      return null;
    }
  }

  async run<T>(
    req: StructuredRequest<T>,
    ctx: { userId: string | null; sessionId?: string | null },
  ): Promise<AIResult<T>> {
    const { provider, limiter, logger } = this.deps;
    const maxRetries = this.deps.maxValidationRetries ?? 1;
    const mode = this.mode;
    const policy = await this.policy();
    const config = taskConfig(req.task, req.config, {
      routing: policy?.modelRouting,
      maxOutputTokens: policy?.maxOutputTokens,
    });
    if (provider.fixedModel) config.model = provider.fixedModel;
    const started = Date.now();
    const base = {
      ownerId: ctx.userId,
      sessionId: ctx.sessionId ?? null,
      task: req.task,
      provider: provider.id,
      model: provider.isMock ? "mock-narrator" : config.model,
      mode,
    };

    if (!this.deps.guard && this.deps.usage && this.deps.dailyLimit && ctx.userId && !provider.isFree) {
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

    const totals: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    let messages: LLMMessage[] = req.messages;
    let lastIssue = "";
    let costUsd = 0;
    let credits = 0;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const reservation = await this.reserve(req, config, messages, ctx, base);
      const attemptStarted = Date.now();
      let attemptUsage: Usage | null = null;
      let attemptModel: string | null = null;
      try {
        const result = await provider.generateStructured({ ...req, messages, config });
        attemptUsage = result.usage;
        attemptModel = result.model;
        totals.inputTokens += result.usage.inputTokens;
        totals.outputTokens += result.usage.outputTokens;
        totals.cacheReadTokens += result.usage.cacheReadTokens;
        totals.cacheWriteTokens = (totals.cacheWriteTokens ?? 0) + (result.usage.cacheWriteTokens ?? 0);

        const parsed = req.schema.safeParse(result.output);
        if (parsed.success) {
          const settled = await this.settle(reservation, {
            status: "ok",
            model: result.model,
            attempt,
            usage: result.usage,
            latencyMs: Date.now() - attemptStarted,
            error: attempt > 1 ? `retried after: ${lastIssue}`.slice(0, 500) : null,
          });
          costUsd += settled.costUsd;
          credits += settled.credits;
          await safeLog(logger, {
            ...base,
            model: result.model,
            status: "ok",
            attempts: attempt,
            usage: totals,
            latencyMs: Date.now() - started,
            // Keep why an earlier attempt was rejected: retries cost money.
            error: attempt > 1 ? `retried after: ${lastIssue}`.slice(0, 500) : null,
            costUsd,
            credits,
          });
          return {
            data: parsed.data,
            usage: totals,
            model: result.model,
            provider: provider.id,
            isMock: provider.isMock,
            attempts: attempt,
            costUsd,
            mode,
          };
        }

        lastIssue = z.prettifyError(parsed.error).slice(0, 1500);
        const settled = await this.settle(reservation, {
          status: "invalid_output",
          model: result.model,
          attempt,
          usage: result.usage,
          latencyMs: Date.now() - attemptStarted,
          error: lastIssue.slice(0, 500),
        });
        costUsd += settled.costUsd;
        credits += settled.credits;
        reservation.settled = true;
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
        if (!reservation.settled) {
          // Usage of a failed call is unknown unless the provider reported it
          // (e.g. ran out of output tokens); a failed request is not billed.
          const settled = await this.settle(reservation, {
            status: aiErr.code === "refused" ? "refused" : aiErr.code === "invalid_output" ? "invalid_output" : "error",
            model: attemptModel,
            attempt,
            usage: aiErr.usage ?? attemptUsage,
            latencyMs: Date.now() - attemptStarted,
            error: aiErr.message.slice(0, 500),
          });
          costUsd += settled.costUsd;
          credits += settled.credits;
          if (aiErr.usage) {
            totals.inputTokens += aiErr.usage.inputTokens;
            totals.outputTokens += aiErr.usage.outputTokens;
            totals.cacheReadTokens += aiErr.usage.cacheReadTokens;
            totals.cacheWriteTokens = (totals.cacheWriteTokens ?? 0) + (aiErr.usage.cacheWriteTokens ?? 0);
          }
        }
        const retryable = aiErr.retryable && aiErr.code === "invalid_output" && attempt <= maxRetries;
        if (!retryable) {
          await safeLog(logger, {
            ...base,
            status: aiErr.code === "refused" ? "refused" : aiErr.code === "rate_limited" ? "rate_limited" : "error",
            attempts: attempt,
            usage: totals,
            latencyMs: Date.now() - started,
            error: aiErr.message.slice(0, 500),
            costUsd,
            credits,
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
      costUsd,
      credits,
    });
    throw new AIError(`AI output failed validation: ${lastIssue.slice(0, 300)}`, "invalid_output");
  }

  /**
   * Reserves one attempt's worst-case cost. Refusals become AIError
   * rate_limited with the guard's message. If the guard itself can't be
   * reached, platform-funded calls are refused (fail closed: an unchecked
   * call could overspend); own-key and local calls go ahead.
   */
  private async reserve<T>(
    req: StructuredRequest<T>,
    config: TaskModelConfig,
    messages: LLMMessage[],
    ctx: { userId: string | null; sessionId?: string | null },
    base: Omit<AIRequestLog, "status" | "attempts" | "usage" | "latencyMs" | "error">,
  ): Promise<Reservation> {
    const guard = this.deps.guard;
    if (!guard) return { id: null, settled: false };
    const mode = this.mode;
    // The demo storyteller costs nothing; the per-minute limiter still applies.
    if (mode === "mock") return { id: null, settled: false };
    if (!ctx.userId) {
      if (mode === "platform") throw new AIError("Sign in to use hosted AI.", "rate_limited", false);
      return { id: null, settled: false };
    }
    let estUsd = 0;
    if (mode === "platform" || mode === "byok") {
      const policy = await this.policy();
      const schemaChars = 4000; // structured-output schema / result tool, roughly
      const inputTokens = estimateInputTokens(req.system, messages, schemaChars);
      estUsd = worstCaseCost(priceFor(this.deps.provider.id, config.model, policy?.prices), inputTokens, config.maxTokens);
    }
    let result;
    try {
      result = await guard.reserve({
        userId: ctx.userId,
        mode,
        provider: this.deps.provider.id,
        model: config.model,
        task: req.task,
        sessionId: ctx.sessionId ?? null,
        estUsd,
      });
    } catch (err) {
      console.error("[ai] cost guard unavailable", err);
      if (mode === "platform") {
        throw new AIError("Hosted AI is unavailable right now because its spending limits can't be checked. Try again shortly.", "provider_error", true);
      }
      return { id: null, settled: false };
    }
    if (!result.ok) {
      await safeLog(this.deps.logger, { ...base, status: "rate_limited", attempts: 0, usage: null, latencyMs: 0, error: result.code });
      throw new AIError(result.message, "rate_limited", result.code === "rate_limited" || result.code === "busy");
    }
    return { id: result.reservationId, settled: false };
  }

  private async settle(
    reservation: Reservation,
    o: { status: AIRequestLog["status"]; model: string | null; attempt: number; usage: Usage | null; latencyMs: number; error: string | null },
  ): Promise<{ costUsd: number; credits: number }> {
    if (!reservation.id || reservation.settled || !this.deps.guard) return { costUsd: 0, credits: 0 };
    reservation.settled = true;
    try {
      const r = await this.deps.guard.settle({
        reservationId: reservation.id,
        status: o.status,
        model: o.model,
        attempts: o.attempt,
        usage: o.usage,
        latencyMs: o.latencyMs,
        error: o.error,
      });
      if (r.alerts.length) void notifyAlerts(r.alerts, this.deps.alertWebhookUrl);
      return { costUsd: r.costUsd, credits: r.credits };
    } catch (err) {
      // The reservation expires and is charged at its estimate: never free.
      console.error("[ai] couldn't settle AI usage", err);
      return { costUsd: 0, credits: 0 };
    }
  }
}

type Reservation = { id: string | null; settled: boolean };

async function safeLog(logger: AIRequestLogger, entry: AIRequestLog) {
  try {
    await logger(entry);
  } catch (err) {
    console.error("[ai] failed to write request log", err);
  }
}
