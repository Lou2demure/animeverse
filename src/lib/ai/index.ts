import "server-only";
import { aiModelLabel, availableAIProviders, env, isDemoMode, platformAnthropicKey, resolvedAIProvider, type AIProviderId } from "@/lib/config/env";
import type { UserSettings } from "@/lib/data/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { MemoryCostGuard, type AccessMode, type CostGuard } from "./cost/guard";
import { SupabaseCostGuard } from "./cost/supabase-guard";
import { loadCredential } from "./credentials";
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

// In live mode ai_settle() (migration 21) writes each attempt's row to
// ai_requests, priced, inside the same transaction that charges for it.
// This logger only keeps the in-memory recent list.
const supabaseLogger: AIRequestLogger = memoryLogger;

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

// ---------------------------------------------------------------- cost guard
let guard: CostGuard | null = null;
let demoGuard: MemoryCostGuard | null = null;

/** The demo-mode guard (one process). */
export function memoryCostGuard(): MemoryCostGuard {
  demoGuard ??= new MemoryCostGuard({ userDailyRequestLimit: env().AI_DAILY_LIMIT_PER_USER });
  return demoGuard;
}

/** Budgets, credits and limits for every model call (Postgres-backed in live mode). */
export function costGuard(): CostGuard {
  guard ??= isDemoMode() ? memoryCostGuard() : new SupabaseCostGuard();
  return guard;
}

/** After an admin changes the settings: drop this instance's cached policy. */
export function invalidateCostPolicy() {
  if (guard instanceof SupabaseCostGuard) guard.invalidate();
}

function createProvider(id: AIProviderId): LLMProvider {
  const e = env();
  if (id === "anthropic") {
    const key = platformAnthropicKey(e);
    if (!key) {
      throw new AIError("Hosted Claude isn't set up on this server. Pick another storyteller in Settings.", "not_configured");
    }
    return new AnthropicProvider(key);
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
      timeoutMs: e.LOCAL_AI_TIMEOUT_MS,
    });
  }
  return new MockProvider();
}

export type StorytellerId = AIProviderId | "byok";

/** Which storyteller a player's setting points at. */
export function storytellerFor(settings: Pick<UserSettings, "storyteller"> | null | undefined): StorytellerId {
  switch (settings?.storyteller) {
    case "claude":
      return "anthropic";
    case "byok":
      return "byok";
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
    byok: { available: available.byok, model: aiModelLabel("anthropic") },
    local: { available: available.local, model: aiModelLabel("local") },
  };
}

// One orchestrator per storyteller. They share the per-minute limiter, the
// cost guard and the logger, so limits hold whichever one a player uses.
const instances = new Map<AIProviderId, AIOrchestrator>();
let limiter: SlidingWindowLimiter | null = null;

function orchestratorFor(provider: LLMProvider, mode?: AccessMode) {
  limiter ??= new SlidingWindowLimiter(env().AI_RATE_LIMIT_PER_MINUTE, 60_000);
  return new AIOrchestrator({
    provider,
    limiter,
    guard: costGuard(),
    mode,
    alertWebhookUrl: env().AI_ALERT_WEBHOOK_URL,
    logger: isDemoMode() ? memoryLogger : supabaseLogger,
  });
}

/** Orchestrator for one server-funded storyteller (the server default when none is given). */
export function getAI(id: AIProviderId = resolvedAIProvider()): AIOrchestrator {
  let instance = instances.get(id);
  if (!instance) {
    instance = orchestratorFor(createProvider(id));
    instances.set(id, instance);
  }
  return instance;
}

/** Orchestrator that bills the player's own Anthropic key. */
export async function getAIWithOwnKey(userId: string): Promise<AIOrchestrator> {
  if (!availableAIProviders().byok) {
    throw new AIError("Own API keys are turned off on this server. Pick another storyteller in Settings.", "not_configured");
  }
  const key = await loadCredential(userId, "anthropic");
  if (!key) {
    throw new AIError("You picked your own Claude API key, but no key is saved. Add one in Settings → Storyteller.", "not_configured");
  }
  return orchestratorFor(new AnthropicProvider(key), "byok");
}

/** Orchestrator for the storyteller this player picked in Settings. */
export async function getAIForPlayer(repo: { getProfile(): Promise<{ id: string; settings: UserSettings }> }): Promise<AIOrchestrator> {
  let profile: { id: string; settings: UserSettings } | null = null;
  try {
    profile = await repo.getProfile();
  } catch (err) {
    // A missing profile shouldn't stop play: use the server's default storyteller.
    console.error("[ai] couldn't read the player's storyteller setting", err);
  }
  const choice = storytellerFor(profile?.settings);
  if (choice === "byok") {
    if (!profile) throw new AIError("Couldn't load your settings to find your API key. Try again.", "provider_error", true);
    return getAIWithOwnKey(profile.id);
  }
  return getAI(choice);
}
