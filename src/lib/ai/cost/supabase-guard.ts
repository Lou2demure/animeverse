import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { CostGuard, CostPolicy, CreditSummary, RejectCode, ReserveRequest, ReserveResult, SettleRequest, SettleResult, SpendAlert } from "./guard";
import { DEFAULT_PRICES, type ModelPrice } from "./prices";

const POLICY_TTL_MS = 30_000;

type PriceRow = {
  provider: string;
  model: string;
  input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  cache_read_usd_per_mtok: number;
  cache_write_usd_per_mtok: number;
  batch_discount: number;
  long_prompt_threshold: number | null;
  long_prompt_multiplier: number;
};

/**
 * Enforces every limit in Postgres (see migration 21). Calls run as the
 * signed-in player, so auth.uid() inside the functions is always the real
 * caller; the browser never sees reservation ids.
 */
export class SupabaseCostGuard implements CostGuard {
  private cached: { at: number; policy: CostPolicy } | null = null;

  async policy(): Promise<CostPolicy> {
    if (this.cached && Date.now() - this.cached.at < POLICY_TTL_MS) return this.cached.policy;
    const db = await createSupabaseServerClient();
    const [settings, prices] = await Promise.all([
      db.from("ai_settings").select("*").maybeSingle(),
      db.from("ai_model_prices").select("*"),
    ]);
    if (settings.error) throw new Error(`AI settings unavailable: ${settings.error.message}`);
    const s = settings.data;
    const policy: CostPolicy = {
      paused: Boolean(s?.platform_paused),
      pauseReason: s?.pause_reason ?? null,
      maxOutputTokens: Number(s?.max_output_tokens ?? 16000),
      modelRouting: (s?.model_routing as Record<string, string>) ?? {},
      batchBackground: Boolean(s?.batch_background),
      prices: prices.data?.length ? (prices.data as PriceRow[]).map(toPrice) : DEFAULT_PRICES,
    };
    this.cached = { at: Date.now(), policy };
    return policy;
  }

  async reserve(req: ReserveRequest): Promise<ReserveResult> {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("ai_reserve", {
      p_mode: req.mode,
      p_provider: req.provider,
      p_model: req.model,
      p_task: req.task,
      p_session_id: req.sessionId,
      p_est_usd: req.estUsd,
      p_batch: req.batch ?? false,
    });
    if (error) throw new Error(`ai_reserve failed: ${error.message}`);
    const r = data as { ok: boolean; reservation_id?: string; held_credits?: number; code?: string; message?: string; retry_after_s?: number | null };
    if (r.ok) return { ok: true, reservationId: r.reservation_id!, heldCredits: Number(r.held_credits ?? 0) };
    return { ok: false, code: (r.code ?? "unavailable") as RejectCode, message: r.message ?? "AI is unavailable.", retryAfterS: r.retry_after_s ?? null };
  }

  async settle(req: SettleRequest): Promise<SettleResult> {
    const db = await createSupabaseServerClient();
    const u = req.usage;
    const { data, error } = await db.rpc("ai_settle", {
      p_reservation: req.reservationId,
      p_status: req.status,
      p_model: req.model,
      p_attempts: req.attempts,
      p_input: u?.inputTokens ?? null,
      p_output: u?.outputTokens ?? null,
      p_cache_read: u?.cacheReadTokens ?? null,
      p_cache_write: u?.cacheWriteTokens ?? null,
      p_latency_ms: req.latencyMs,
      p_error: req.error,
      p_batch: req.batch ?? false,
    });
    if (error) throw new Error(`ai_settle failed: ${error.message}`);
    const r = data as { cost_usd: number; credits: number; cache_savings_usd: number; alerts: { period: "day" | "month"; threshold: number; spent_usd: number; budget_usd: number }[] };
    return {
      costUsd: Number(r.cost_usd),
      credits: Number(r.credits),
      cacheSavingsUsd: Number(r.cache_savings_usd),
      alerts: (r.alerts ?? []).map(
        (a): SpendAlert => ({ period: a.period, threshold: a.threshold, spentUsd: Number(a.spent_usd), budgetUsd: Number(a.budget_usd) }),
      ),
    };
  }

  async credits(): Promise<CreditSummary> {
    const db = await createSupabaseServerClient();
    const { data, error } = await db.rpc("ai_my_credits");
    if (error) throw new Error(error.message);
    const r = data as Record<string, number | boolean>;
    return {
      free: Number(r.free),
      paid: Number(r.paid),
      held: Number(r.held),
      freeMonthly: Number(r.free_monthly),
      creditsPerUsd: Number(r.credits_per_usd),
      paused: Boolean(r.paused),
      isAdmin: Boolean(r.is_admin),
      daySpentUsd: Number(r.day_spent_usd),
      dayLimitUsd: Number(r.day_limit_usd),
      monthSpentUsd: Number(r.month_spent_usd),
      monthLimitUsd: Number(r.month_limit_usd),
    };
  }

  /** Drops the cached policy (after an admin edits the settings). */
  invalidate() {
    this.cached = null;
  }
}

function toPrice(r: PriceRow): ModelPrice {
  return {
    provider: r.provider,
    model: r.model,
    input: Number(r.input_usd_per_mtok),
    output: Number(r.output_usd_per_mtok),
    cacheRead: Number(r.cache_read_usd_per_mtok),
    cacheWrite: Number(r.cache_write_usd_per_mtok),
    batchDiscount: Number(r.batch_discount),
    longPromptThreshold: r.long_prompt_threshold ?? undefined,
    longPromptMultiplier: Number(r.long_prompt_multiplier),
  };
}
