import "server-only";
import { env, isDemoMode } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { costGuard, invalidateCostPolicy, memoryCostGuard } from "./index";
import { isBackgroundTask } from "./model-config";
import { costOf, priceFor, type ModelPrice } from "./cost/prices";
import { AI_TASKS, type AITask } from "./types";

/**
 * The AI cost dashboard's data. Live mode reads ai_admin_overview() (admins
 * only, checked in Postgres); demo mode builds the same shape from the
 * in-process guard.
 */
export type AdminSettings = {
  platform_paused: boolean;
  pause_reason: string | null;
  daily_budget_usd: number;
  monthly_budget_usd: number;
  user_daily_limit_usd: number;
  user_monthly_limit_usd: number;
  user_daily_request_limit: number;
  credits_per_usd: number;
  free_monthly_credits: number;
  rate_limit_per_minute: number;
  max_concurrent_per_user: number;
  max_output_tokens: number;
  alert_thresholds: number[];
  model_routing: Record<string, string>;
  batch_background: boolean;
};

type TokenRow = { input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_creation_tokens: number };

export type AdminOverview = {
  settings: AdminSettings;
  month: { spent_usd: number; held_usd: number; requests: number };
  today: { spent_usd: number; held_usd: number; requests: number };
  totals: TokenRow & { requests: number; failed: number; cost_usd: number; platform_cost_usd: number; cache_savings_usd: number; batch_savings_usd: number; rejected: number };
  daily: { day: string; spent_usd: number; requests: number }[];
  by_mode: { mode: string; requests: number; cost_usd: number; output_tokens: number }[];
  by_model: (TokenRow & { provider: string; model: string; requests: number; cost_usd: number })[];
  by_task: { task: string; requests: number; cost_usd: number; avg_output_tokens: number; cache_read_tokens: number; input_tokens: number }[];
  by_task_model: (TokenRow & { task: string; provider: string; model: string; requests: number; cost_usd: number })[];
  top_scenarios: { scenario_id: string; title: string; requests: number; cost_usd: number }[];
  top_users: { user_id: string; email: string | null; display_name: string | null; requests: number; cost_usd: number; platform_cost_usd: number; free_balance: number | null; paid_balance: number | null }[];
  alerts: { period_kind: string; period_start: string; threshold: number; spent_usd: number; budget_usd: number; fired_at: string }[];
  prices: { provider: string; model: string; input_usd_per_mtok: number; output_usd_per_mtok: number; cache_read_usd_per_mtok: number; cache_write_usd_per_mtok: number }[];
};

export async function isAIAdmin(userId: string): Promise<boolean> {
  // Demo mode is a single-person local install: its user runs the dashboard.
  if (isDemoMode()) return true;
  try {
    return (await costGuard().credits(userId)).isAdmin;
  } catch {
    return false;
  }
}

export async function getAdminOverview(days = 30): Promise<AdminOverview> {
  if (isDemoMode()) return demoOverview();
  const db = await createSupabaseServerClient();
  const { data, error } = await db.rpc("ai_admin_overview", { p_days: days });
  if (error) throw new Error(error.message);
  return data as AdminOverview;
}

export async function updateAdminSettings(patch: Partial<AdminSettings>) {
  if (isDemoMode()) {
    const s = memoryCostGuard().settings;
    const map: Record<string, keyof typeof s> = {
      platform_paused: "paused",
      pause_reason: "pauseReason",
      daily_budget_usd: "dailyBudgetUsd",
      monthly_budget_usd: "monthlyBudgetUsd",
      user_daily_limit_usd: "userDailyLimitUsd",
      user_monthly_limit_usd: "userMonthlyLimitUsd",
      user_daily_request_limit: "userDailyRequestLimit",
      credits_per_usd: "creditsPerUsd",
      free_monthly_credits: "freeMonthlyCredits",
      rate_limit_per_minute: "rateLimitPerMinute",
      max_concurrent_per_user: "maxConcurrentPerUser",
      max_output_tokens: "maxOutputTokens",
      alert_thresholds: "alertThresholds",
      model_routing: "modelRouting",
      batch_background: "batchBackground",
    };
    for (const [k, v] of Object.entries(patch)) if (map[k] && v !== undefined) (s as Record<string, unknown>)[map[k]] = v;
    return;
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc("ai_admin_update_settings", { p: patch });
  if (error) throw new Error(error.message);
  invalidateCostPolicy();
}

export async function adjustCredits(user: string, delta: number, kind: "grant" | "purchase" | "adjust", note: string) {
  if (isDemoMode()) {
    memoryCostGuard().adjustCredits(user, delta);
    return;
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc("ai_admin_adjust_credits", { p_user: user, p_delta: delta, p_kind: kind, p_note: note });
  if (error) throw new Error(error.message);
}

export async function upsertPrice(p: { provider: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number }) {
  if (isDemoMode()) {
    const prices = memoryCostGuard().prices;
    const i = prices.findIndex((x) => x.provider === p.provider && x.model === p.model);
    const row: ModelPrice = { ...p, batchDiscount: 0.5 };
    if (i >= 0) prices[i] = { ...prices[i], ...row };
    else prices.push(row);
    return;
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.rpc("ai_admin_upsert_price", {
    p_provider: p.provider,
    p_model: p.model,
    p_input: p.input,
    p_output: p.output,
    p_cache_read: p.cacheRead,
    p_cache_write: p.cacheWrite,
  });
  if (error) throw new Error(error.message);
  invalidateCostPolicy();
}

/**
 * Measured savings this month. Each figure comes from real token counts:
 * - cache: cached tokens read at the cache price instead of the input price,
 *   minus the premium paid to write the cache;
 * - batch: batch calls cost half, so they saved what they cost;
 * - routing: background calls priced at the main model's rates (same token
 *   counts) minus what they cost on the cheaper model.
 */
export function savingsOf(o: AdminOverview, mainModel = env().AI_MODEL) {
  const prices: ModelPrice[] = o.prices.map((p) => ({
    provider: p.provider,
    model: p.model,
    input: p.input_usd_per_mtok,
    output: p.output_usd_per_mtok,
    cacheRead: p.cache_read_usd_per_mtok,
    cacheWrite: p.cache_write_usd_per_mtok,
    batchDiscount: 0.5,
  }));
  let routing = 0;
  for (const r of o.by_task_model) {
    if (!(AI_TASKS as readonly string[]).includes(r.task) || !isBackgroundTask(r.task as AITask) || r.model === mainModel) continue;
    const usage = { inputTokens: r.input_tokens, outputTokens: r.output_tokens, cacheReadTokens: r.cache_read_tokens, cacheWriteTokens: r.cache_creation_tokens };
    routing += costOf(priceFor(r.provider, mainModel, prices), usage) - r.cost_usd;
  }
  const t = o.totals;
  const promptTokens = t.input_tokens + t.cache_read_tokens + t.cache_creation_tokens;
  return {
    cacheUsd: t.cache_savings_usd,
    batchUsd: t.batch_savings_usd,
    routingUsd: Math.max(0, Math.round(routing * 1e6) / 1e6),
    cacheHitRate: promptTokens ? t.cache_read_tokens / promptTokens : 0,
  };
}

function demoOverview(): AdminOverview {
  const g = memoryCostGuard();
  const s = g.settings;
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const rows = g.records.filter((r) => r.at >= monthStart.getTime() && !r.rejected);
  const sum = (xs: typeof rows, f: (r: (typeof rows)[number]) => number) => xs.reduce((a, r) => a + f(r), 0);
  const tok = (xs: typeof rows): TokenRow => ({
    input_tokens: sum(xs, (r) => r.usage?.inputTokens ?? 0),
    output_tokens: sum(xs, (r) => r.usage?.outputTokens ?? 0),
    cache_read_tokens: sum(xs, (r) => r.usage?.cacheReadTokens ?? 0),
    cache_creation_tokens: sum(xs, (r) => r.usage?.cacheWriteTokens ?? 0),
  });
  const group = <K extends string>(key: (r: (typeof rows)[number]) => K) => {
    const m = new Map<K, typeof rows>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return [...m.entries()];
  };
  const spend = g.platformSpend();
  return {
    settings: {
      platform_paused: s.paused,
      pause_reason: s.pauseReason,
      daily_budget_usd: s.dailyBudgetUsd,
      monthly_budget_usd: s.monthlyBudgetUsd,
      user_daily_limit_usd: s.userDailyLimitUsd,
      user_monthly_limit_usd: s.userMonthlyLimitUsd,
      user_daily_request_limit: s.userDailyRequestLimit,
      credits_per_usd: s.creditsPerUsd,
      free_monthly_credits: s.freeMonthlyCredits,
      rate_limit_per_minute: s.rateLimitPerMinute,
      max_concurrent_per_user: s.maxConcurrentPerUser,
      max_output_tokens: s.maxOutputTokens,
      alert_thresholds: s.alertThresholds,
      model_routing: s.modelRouting,
      batch_background: s.batchBackground,
    },
    month: { spent_usd: spend.month.spent, held_usd: spend.month.held, requests: rows.filter((r) => r.mode === "platform").length },
    today: { spent_usd: spend.day.spent, held_usd: spend.day.held, requests: rows.filter((r) => r.mode === "platform" && Date.now() - r.at < 86_400_000).length },
    totals: {
      ...tok(rows),
      requests: rows.length,
      failed: rows.filter((r) => r.status !== "ok").length,
      cost_usd: sum(rows, (r) => r.costUsd),
      platform_cost_usd: sum(rows.filter((r) => r.mode === "platform"), (r) => r.costUsd),
      cache_savings_usd: sum(rows, (r) => r.cacheSavingsUsd),
      batch_savings_usd: sum(rows.filter((r) => r.batch), (r) => r.costUsd),
      rejected: g.records.filter((r) => r.rejected && r.at >= monthStart.getTime()).length,
    },
    daily: group((r) => new Date(r.at).toISOString().slice(0, 10)).map(([day, xs]) => ({
      day,
      spent_usd: sum(xs.filter((r) => r.mode === "platform"), (r) => r.costUsd),
      requests: xs.length,
    })),
    by_mode: group((r) => r.mode).map(([mode, xs]) => ({ mode, requests: xs.length, cost_usd: sum(xs, (r) => r.costUsd), output_tokens: tok(xs).output_tokens })),
    by_model: group((r) => `${r.provider}|${r.model ?? "?"}`).map(([k, xs]) => ({
      provider: k.split("|")[0],
      model: k.split("|")[1],
      requests: xs.length,
      cost_usd: sum(xs, (r) => r.costUsd),
      ...tok(xs),
    })),
    by_task: group((r) => r.task).map(([task, xs]) => ({
      task,
      requests: xs.length,
      cost_usd: sum(xs, (r) => r.costUsd),
      avg_output_tokens: Math.round(tok(xs).output_tokens / xs.length),
      cache_read_tokens: tok(xs).cache_read_tokens,
      input_tokens: tok(xs).input_tokens,
    })),
    by_task_model: group((r) => `${r.task}|${r.provider}|${r.model ?? "?"}`)
      .filter(([, xs]) => xs[0].mode === "platform")
      .map(([k, xs]) => {
        const [task, provider, model] = k.split("|");
        return { task, provider, model, requests: xs.length, cost_usd: sum(xs, (r) => r.costUsd), ...tok(xs) };
      }),
    top_scenarios: [],
    top_users: group((r) => r.userId).map(([user_id, xs]) => ({
      user_id,
      email: null,
      display_name: null,
      requests: xs.length,
      cost_usd: sum(xs, (r) => r.costUsd),
      platform_cost_usd: sum(xs.filter((r) => r.mode === "platform"), (r) => r.costUsd),
      free_balance: null,
      paid_balance: null,
    })),
    alerts: [],
    prices: g.prices.map((p) => ({
      provider: p.provider,
      model: p.model,
      input_usd_per_mtok: p.input,
      output_usd_per_mtok: p.output,
      cache_read_usd_per_mtok: p.cacheRead,
      cache_write_usd_per_mtok: p.cacheWrite,
    })),
  };
}
