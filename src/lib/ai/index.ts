import "server-only";
import { env, isDemoMode, resolvedAIProvider } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AIOrchestrator, type AIRequestLog, type AIRequestLogger } from "./orchestrator";
import { AnthropicProvider } from "./providers/anthropic";
import { MockProvider } from "./providers/mock";
import { SlidingWindowLimiter } from "./rate-limit";
import { AIError, type LLMProvider } from "./types";

import "./tasks";
export { AIError } from "./types";
export type { AIResult } from "./orchestrator";

/** Recent log entries kept in memory (demo mode has no ai_requests table). */
const recentLogs: AIRequestLog[] = [];
export function recentAIRequestLogs() {
  return [...recentLogs];
}

const memoryLogger: AIRequestLogger = (entry) => {
  recentLogs.push(entry);
  if (recentLogs.length > 200) recentLogs.shift();
  if (entry.status !== "ok") console.warn("[ai]", entry.task, entry.status, entry.error ?? "");
};

const supabaseLogger: AIRequestLogger = async (entry) => {
  memoryLogger(entry);
  if (!entry.ownerId) return;
  const db = await createSupabaseServerClient();
  const { error } = await db.from("ai_requests").insert({
    owner_id: entry.ownerId,
    session_id: entry.sessionId,
    task: entry.task,
    provider: entry.provider,
    model: entry.model,
    status: entry.status,
    attempts: entry.attempts,
    input_tokens: entry.usage?.inputTokens ?? null,
    output_tokens: entry.usage?.outputTokens ?? null,
    cache_read_tokens: entry.usage?.cacheReadTokens ?? null,
    latency_ms: entry.latencyMs,
    error: entry.error,
  });
  if (error) console.error("[ai] log insert failed", error.message);
};

function createProvider(): LLMProvider {
  const e = env();
  if (resolvedAIProvider(e) === "anthropic") {
    if (!e.ANTHROPIC_API_KEY) throw new AIError("AI_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set.", "not_configured");
    return new AnthropicProvider(e.ANTHROPIC_API_KEY);
  }
  return new MockProvider();
}

let instance: AIOrchestrator | null = null;

/** Process-wide orchestrator (provider clients are reusable). */
export function getAI(): AIOrchestrator {
  if (!instance) {
    instance = new AIOrchestrator({
      provider: createProvider(),
      limiter: new SlidingWindowLimiter(env().AI_RATE_LIMIT_PER_MINUTE, 60_000),
      logger: isDemoMode() ? memoryLogger : supabaseLogger,
    });
  }
  return instance;
}
