import "server-only";
import { env, isDemoMode, platformAnthropicKey, resolvedAIProvider, type AIProviderId } from "@/lib/config/env";
import { MemoryCostGuard, type CostGuard } from "./cost/guard";
import { SupabaseCostGuard } from "./cost/supabase-guard";
import { AIOrchestrator, type AIRequestLogger } from "./orchestrator";
import { AnthropicProvider } from "./providers/anthropic";
import { LocalProvider } from "./providers/local";
import { MockProvider } from "./providers/mock";
import { SlidingWindowLimiter } from "./rate-limit";
import { AIError, type LLMProvider } from "./types";

import "./tasks";
export { AIError } from "./types";
export type { AIResult } from "./orchestrator";

/**
 * Failures go to the server log. The priced record of each call is written by
 * the cost guard: in live mode ai_settle() adds the ai_requests row in the
 * same transaction that counts it against the budget.
 */
const logger: AIRequestLogger = (entry) => {
  if (entry.status !== "ok") console.warn("[ai]", entry.task, entry.status, entry.error ?? "");
};

// ---------------------------------------------------------------- cost guard
let guard: CostGuard | null = null;

/** Budgets and limits for every model call (Postgres-backed in live mode). */
function costGuard(): CostGuard {
  guard ??= isDemoMode() ? new MemoryCostGuard({ userDailyRequestLimit: env().AI_DAILY_LIMIT_PER_USER }) : new SupabaseCostGuard();
  return guard;
}

function createProvider(id: AIProviderId): LLMProvider {
  const e = env();
  if (id === "anthropic") {
    const key = platformAnthropicKey(e);
    if (!key) {
      throw new AIError("Hosted Claude isn't set up on this server.", "not_configured");
    }
    return new AnthropicProvider(key);
  }
  if (id === "local") {
    if (!e.LOCAL_AI_MODEL) {
      throw new AIError("The local AI isn't set up: LOCAL_AI_MODEL is not set. See docs/LOCAL_AI.md.", "not_configured");
    }
    return new LocalProvider({
      baseUrl: e.LOCAL_AI_URL,
      model: e.LOCAL_AI_MODEL,
      contextTokens: e.LOCAL_AI_CONTEXT_TOKENS,
      apiKey: e.LOCAL_AI_API_KEY,
      timeoutMs: e.LOCAL_AI_TIMEOUT_MS,
    });
  }
  return new MockProvider();
}

let instance: AIOrchestrator | null = null;

/** The AI behind "Describe with AI" on character art, the only thing that uses AI. */
export function getAI(): AIOrchestrator {
  instance ??= new AIOrchestrator({
    provider: createProvider(resolvedAIProvider()),
    limiter: new SlidingWindowLimiter(env().AI_RATE_LIMIT_PER_MINUTE, 60_000),
    guard: costGuard(),
    alertWebhookUrl: env().AI_ALERT_WEBHOOK_URL,
    logger,
  });
  return instance;
}
