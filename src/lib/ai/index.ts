import "server-only";
import { aiModelLabel, availableAIProviders, env, isDemoMode, resolvedAIProvider, type AIProviderId } from "@/lib/config/env";
import type { UserSettings } from "@/lib/data/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AIOrchestrator, type AIRequestLog, type AIRequestLogger } from "./orchestrator";
import { AnthropicProvider } from "./providers/anthropic";
import { LocalProvider } from "./providers/local";
import { MockProvider } from "./providers/mock";
import { SlidingWindowLimiter } from "./rate-limit";
import { MemoryUsageStore, type UsageStore } from "./usage";
import { AIError, type LLMProvider } from "./types";

import "./tasks";
export { AIError } from "./types";
export type { AIResult } from "./orchestrator";

/** Recent log entries kept in memory (demo mode has no ai_requests table). */
const recentLogs: AIRequestLog[] = [];
export function recentAIRequestLogs() {
  return [...recentLogs];
}

/** Demo mode / fallback usage counts (one server instance). */
const memoryUsage = new MemoryUsageStore();

const memoryLogger: AIRequestLogger = (entry) => {
  memoryUsage.record(entry);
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

/** Counts from ai_requests, so every server instance sees the same quota. */
const supabaseUsage: UsageStore = {
  async countSince(_userId, sinceMs) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("recent_ai_request_count", { window_seconds: Math.ceil(sinceMs / 1000) });
    if (error) throw new Error(error.message);
    return Number(data ?? 0);
  },
  async summary(_userId, since) {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("ai_usage_summary", { p_since: since.toISOString() });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r: { task: string; calls: number; failures: number; input_tokens: number; output_tokens: number }) => ({
      task: r.task,
      calls: Number(r.calls),
      failures: Number(r.failures),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
    }));
  },
};

/** The current user's AI usage since a date (their own rows only). */
export function usageStore(): UsageStore {
  return isDemoMode() ? memoryUsage : supabaseUsage;
}

function createProvider(id: AIProviderId): LLMProvider {
  const e = env();
  if (id === "anthropic") {
    if (!e.ANTHROPIC_API_KEY) {
      throw new AIError("The Claude storyteller isn't set up: ANTHROPIC_API_KEY is not set. Pick another storyteller in Settings.", "not_configured");
    }
    return new AnthropicProvider(e.ANTHROPIC_API_KEY);
  }
  if (id === "local") {
    if (!e.LOCAL_AI_MODEL) {
      throw new AIError("The local storyteller isn't set up: LOCAL_AI_MODEL is not set. See docs/LOCAL_AI.md.", "not_configured");
    }
    return new LocalProvider({
      baseUrl: e.LOCAL_AI_URL,
      model: e.LOCAL_AI_MODEL,
      contextTokens: e.LOCAL_AI_CONTEXT_TOKENS,
      apiKey: e.LOCAL_AI_API_KEY,
    });
  }
  return new MockProvider();
}

/** Which storyteller a player's setting points at. */
export function storytellerFor(settings: Pick<UserSettings, "storyteller"> | null | undefined): AIProviderId {
  switch (settings?.storyteller) {
    case "claude":
      return "anthropic";
    case "local":
      return "local";
    default:
      return resolvedAIProvider();
  }
}

/** What Settings shows about each storyteller. */
export function storytellerOptions() {
  const available = availableAIProviders();
  return {
    serverDefault: resolvedAIProvider(),
    claude: { available: available.anthropic, model: aiModelLabel("anthropic") },
    local: { available: available.local, model: aiModelLabel("local") },
  };
}

// One orchestrator per storyteller. They share the per-minute limiter, the
// usage counts and the logger, so limits hold whichever one a player uses.
const instances = new Map<AIProviderId, AIOrchestrator>();
let limiter: SlidingWindowLimiter | null = null;

/** Orchestrator for one storyteller (the server default when none is given). */
export function getAI(id: AIProviderId = resolvedAIProvider()): AIOrchestrator {
  let instance = instances.get(id);
  if (!instance) {
    limiter ??= new SlidingWindowLimiter(env().AI_RATE_LIMIT_PER_MINUTE, 60_000);
    instance = new AIOrchestrator({
      provider: createProvider(id),
      limiter,
      usage: usageStore(),
      dailyLimit: env().AI_DAILY_LIMIT_PER_USER,
      logger: isDemoMode() ? memoryLogger : supabaseLogger,
    });
    instances.set(id, instance);
  }
  return instance;
}

/** Orchestrator for the storyteller this player picked in Settings. */
export async function getAIForPlayer(repo: { getProfile(): Promise<{ settings: UserSettings }> }): Promise<AIOrchestrator> {
  let settings: UserSettings | null = null;
  try {
    settings = (await repo.getProfile()).settings;
  } catch (err) {
    // A missing profile shouldn't stop play: use the server's default storyteller.
    console.error("[ai] couldn't read the player's storyteller setting", err);
  }
  return getAI(storytellerFor(settings));
}
