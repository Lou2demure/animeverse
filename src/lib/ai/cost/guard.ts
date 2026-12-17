import type { AIRequestLog } from "../orchestrator";
import type { Usage } from "../types";
import { cacheSavingsOf, costOf, DEFAULT_PRICES, priceFor, type ModelPrice } from "./prices";

/**
 * Who pays for a call:
 * - platform: the site's own Anthropic account (budgets, limits, credits)
 * - byok:     the player's own API key (rate limits only)
 * - local:    a model on the player's hardware (rate limits only)
 * - mock:     the demo storyteller (free)
 */
export type AccessMode = "platform" | "byok" | "local" | "mock";

export type CostPolicy = {
  paused: boolean;
  pauseReason: string | null;
  maxOutputTokens: number;
  /** task → model, set by an admin. Wins over AI_MODEL_<TASK>. */
  modelRouting: Record<string, string>;
  batchBackground: boolean;
  prices: ModelPrice[];
};

export type ReserveRequest = {
  userId: string;
  mode: AccessMode;
  provider: string;
  model: string;
  task: string;
  sessionId: string | null;
  estUsd: number;
  /** A Message Batches job: held up to a day, and doesn't take a concurrency slot. */
  batch?: boolean;
};

export type RejectCode = "rate_limited" | "busy" | "paused" | "platform_budget" | "user_limit" | "credits" | "unavailable";

export type ReserveResult =
  | { ok: true; reservationId: string; heldCredits: number }
  | { ok: false; code: RejectCode; message: string; retryAfterS: number | null };

export type SettleRequest = {
  reservationId: string;
  status: AIRequestLog["status"];
  model: string | null;
  attempts: number;
  usage: Usage | null;
  latencyMs: number;
  error: string | null;
  batch?: boolean;
};

export type SpendAlert = { period: "day" | "month"; threshold: number; spentUsd: number; budgetUsd: number };

export type SettleResult = { costUsd: number; credits: number; cacheSavingsUsd: number; alerts: SpendAlert[] };

export type CreditSummary = {
  free: number;
  paid: number;
  held: number;
  freeMonthly: number;
  creditsPerUsd: number;
  paused: boolean;
  isAdmin: boolean;
  daySpentUsd: number;
  dayLimitUsd: number;
  monthSpentUsd: number;
  monthLimitUsd: number;
};

/**
 * The server-side gate in front of every model call. The Supabase guard
 * enforces everything in the database (ai_reserve / ai_settle), so limits
 * hold across server instances, browser tabs and devices. The memory guard
 * does the same in one process, for demo mode and tests.
 */
export interface CostGuard {
  policy(): Promise<CostPolicy>;
  reserve(req: ReserveRequest): Promise<ReserveResult>;
  settle(req: SettleRequest): Promise<SettleResult>;
  credits(userId: string): Promise<CreditSummary>;
}

export type MemoryGuardSettings = {
  paused: boolean;
  pauseReason: string | null;
  dailyBudgetUsd: number;
  monthlyBudgetUsd: number;
  userDailyLimitUsd: number;
  userMonthlyLimitUsd: number;
  userDailyRequestLimit: number;
  creditsPerUsd: number;
  freeMonthlyCredits: number;
  rateLimitPerMinute: number;
  maxConcurrentPerUser: number;
  maxOutputTokens: number;
  alertThresholds: number[];
  modelRouting: Record<string, string>;
  batchBackground: boolean;
};

export const DEFAULT_GUARD_SETTINGS: MemoryGuardSettings = {
  paused: false,
  pauseReason: null,
  dailyBudgetUsd: 2,
  monthlyBudgetUsd: 20,
  userDailyLimitUsd: 0.5,
  userMonthlyLimitUsd: 3,
  userDailyRequestLimit: 400,
  creditsPerUsd: 1000,
  freeMonthlyCredits: 1000,
  rateLimitPerMinute: 10,
  maxConcurrentPerUser: 2,
  maxOutputTokens: 16000,
  alertThresholds: [50, 80, 100],
  modelRouting: {},
  batchBackground: false,
};

type Reservation = ReserveRequest & { id: string; heldCredits: number; at: number; expiresAt: number; active: boolean };
type Account = { free: number; paid: number; held: number; month: string };
export type MemoryRecord = {
  at: number;
  userId: string;
  mode: AccessMode;
  provider: string;
  model: string | null;
  task: string;
  sessionId: string | null;
  status: AIRequestLog["status"];
  usage: Usage | null;
  costUsd: number;
  credits: number;
  cacheSavingsUsd: number;
  batch: boolean;
  rejected?: RejectCode;
};

const DAY = 86_400_000;
const PLATFORM = "platform";
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);

/** In-process guard: demo mode (one server) and unit tests. */
export class MemoryCostGuard implements CostGuard {
  readonly settings: MemoryGuardSettings;
  readonly records: MemoryRecord[] = [];
  readonly admins = new Set<string>();
  private readonly reservations = new Map<string, Reservation>();
  private readonly accounts = new Map<string, Account>();
  private readonly spend = new Map<string, { spent: number; held: number }>();
  private readonly firedAlerts = new Set<string>();
  private seq = 0;

  constructor(
    settings: Partial<MemoryGuardSettings> = {},
    private readonly now: () => number = Date.now,
    readonly prices: ModelPrice[] = DEFAULT_PRICES,
  ) {
    this.settings = { ...DEFAULT_GUARD_SETTINGS, ...settings };
  }

  async policy(): Promise<CostPolicy> {
    const s = this.settings;
    return {
      paused: s.paused,
      pauseReason: s.pauseReason,
      maxOutputTokens: s.maxOutputTokens,
      modelRouting: s.modelRouting,
      batchBackground: s.batchBackground,
      prices: this.prices,
    };
  }

  private account(userId: string): Account {
    const month = monthKey(this.now());
    let acc = this.accounts.get(userId);
    if (!acc) {
      acc = { free: 0, paid: 0, held: 0, month: "" };
      this.accounts.set(userId, acc);
    }
    if (acc.month !== month) {
      acc.free = this.settings.freeMonthlyCredits;
      acc.month = month;
    }
    return acc;
  }

  /** Adds (or with a negative number removes, down to zero) bought or granted credits. */
  adjustCredits(userId: string, delta: number) {
    const acc = this.account(userId);
    acc.paid = Math.max(0, acc.paid + delta);
    return acc.paid;
  }

  private counter(scope: string, kind: "day" | "month") {
    const t = this.now();
    const key = `${scope}|${kind}|${kind === "day" ? dayKey(t) : monthKey(t)}`;
    let c = this.spend.get(key);
    if (!c) {
      c = { spent: 0, held: 0 };
      this.spend.set(key, c);
    }
    return c;
  }

  private bump(scope: string, spent: number, held: number) {
    for (const kind of ["day", "month"] as const) {
      const c = this.counter(scope, kind);
      c.spent += spent;
      c.held = Math.max(0, c.held + held);
    }
  }

  private finish(r: Reservation, cost: number): number {
    r.active = false;
    if (r.mode !== "platform") return 0;
    const acc = this.account(r.userId);
    const want = this.admins.has(r.userId) ? 0 : Math.ceil(Math.max(cost, 0) * this.settings.creditsPerUsd - 1e-9);
    const fromFree = Math.min(want, acc.free);
    const fromPaid = Math.min(want - fromFree, acc.paid);
    acc.free -= fromFree;
    acc.paid -= fromPaid;
    acc.held = Math.max(0, acc.held - r.heldCredits);
    this.bump(PLATFORM, cost, -r.estUsd);
    this.bump(r.userId, cost, -r.estUsd);
    return fromFree + fromPaid;
  }

  async reserve(req: ReserveRequest): Promise<ReserveResult> {
    const s = this.settings;
    const t = this.now();
    const admin = this.admins.has(req.userId);
    const acc = this.account(req.userId);
    for (const r of this.reservations.values()) {
      if (r.userId === req.userId && r.active && r.expiresAt < t) this.finish(r, r.estUsd);
    }
    const mine = [...this.reservations.values()].filter((r) => r.userId === req.userId);
    const est = Math.max(0, req.estUsd);
    const need = req.mode === "platform" ? Math.ceil(est * s.creditsPerUsd - 1e-9) : 0;
    let reject: Extract<ReserveResult, { ok: false }> | null = null;
    const no = (code: RejectCode, message: string, retryAfterS: number | null = null) => ({ ok: false as const, code, message, retryAfterS });

    if (mine.filter((r) => t - r.at < 60_000).length >= s.rateLimitPerMinute) {
      reject = no("rate_limited", "Too many AI requests. Wait a minute and try again.", 60);
    } else if (mine.filter((r) => r.active && !r.batch).length >= s.maxConcurrentPerUser) {
      reject = no("busy", "Another AI request of yours is still running. Try again when it finishes.", 10);
    } else if (req.mode === "platform") {
      const pday = this.counter(PLATFORM, "day");
      const pmonth = this.counter(PLATFORM, "month");
      const uday = this.counter(req.userId, "day");
      const umonth = this.counter(req.userId, "month");
      const calls = this.records.filter((r) => r.userId === req.userId && r.mode === "platform" && !r.rejected && t - r.at < DAY).length;
      if (s.paused) reject = no("paused", "Hosted AI is paused right now. You can keep playing with your own API key or a local model (Settings → Storyteller).");
      else if (pday.spent + pday.held + est > s.dailyBudgetUsd) reject = no("platform_budget", "Hosted AI has reached today's budget. It resets at midnight UTC.");
      else if (pmonth.spent + pmonth.held + est > s.monthlyBudgetUsd) reject = no("platform_budget", "Hosted AI has reached this month's budget.");
      else if (!admin && calls >= s.userDailyRequestLimit) reject = no("user_limit", "You've reached today's limit for hosted AI turns. It resets within 24 hours.");
      else if (!admin && uday.spent + uday.held + est > s.userDailyLimitUsd) reject = no("user_limit", "You've reached today's hosted AI allowance.");
      else if (!admin && umonth.spent + umonth.held + est > s.userMonthlyLimitUsd) reject = no("user_limit", "You've reached this month's hosted AI allowance.");
      else if (!admin && acc.free + acc.paid - acc.held < need)
        reject = no("credits", `Not enough AI credits for this request (needs up to ${need}, you have ${Math.max(0, acc.free + acc.paid - acc.held)}).`);
    }

    if (reject) {
      this.records.push({ ...this.baseRecord(req), status: "rate_limited", usage: null, costUsd: 0, credits: 0, cacheSavingsUsd: 0, batch: false, rejected: reject.code });
      return reject;
    }
    const id = `r${++this.seq}`;
    const held = req.mode === "platform" && !admin ? need : 0;
    this.reservations.set(id, {
      ...req,
      estUsd: req.mode === "platform" ? est : 0,
      id,
      heldCredits: held,
      at: t,
      expiresAt: t + (req.batch ? 25 * 3_600_000 : 10 * 60_000),
      active: true,
    });
    if (req.mode === "platform") {
      acc.held += held;
      this.bump(PLATFORM, 0, est);
      this.bump(req.userId, 0, est);
    }
    return { ok: true, reservationId: id, heldCredits: held };
  }

  private baseRecord(req: ReserveRequest) {
    return { at: this.now(), userId: req.userId, mode: req.mode, provider: req.provider, model: req.model, task: req.task, sessionId: req.sessionId };
  }

  async settle(req: SettleRequest): Promise<SettleResult> {
    const r = this.reservations.get(req.reservationId);
    if (!r || !r.active) throw new Error("reservation not found or already settled");
    const model = req.model || r.model;
    const price = priceFor(r.provider, model, this.prices);
    const usage = req.usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    let cost = costOf(price, usage, req.batch);
    const cacheSavingsUsd = cacheSavingsOf(price, usage);
    let credits = 0;
    if (r.mode === "platform") {
      cost = Math.min(cost, Math.max(r.estUsd * 2, 0.01));
      credits = this.finish(r, cost);
    } else {
      this.finish(r, 0);
    }
    this.records.push({
      ...this.baseRecord(r),
      model,
      status: req.status,
      usage: req.usage,
      costUsd: cost,
      credits,
      cacheSavingsUsd,
      batch: !!req.batch,
    });
    const alerts: SpendAlert[] = [];
    if (r.mode === "platform") {
      for (const kind of ["day", "month"] as const) {
        const c = this.counter(PLATFORM, kind);
        const budget = kind === "day" ? this.settings.dailyBudgetUsd : this.settings.monthlyBudgetUsd;
        if (budget <= 0) continue;
        for (const threshold of this.settings.alertThresholds) {
          const key = `${kind}|${kind === "day" ? dayKey(this.now()) : monthKey(this.now())}|${threshold}`;
          if (c.spent >= (budget * threshold) / 100 && !this.firedAlerts.has(key)) {
            this.firedAlerts.add(key);
            alerts.push({ period: kind, threshold, spentUsd: c.spent, budgetUsd: budget });
          }
        }
      }
    }
    return { costUsd: cost, credits, cacheSavingsUsd, alerts };
  }

  async credits(userId: string): Promise<CreditSummary> {
    const acc = this.account(userId);
    const s = this.settings;
    return {
      free: acc.free,
      paid: acc.paid,
      held: acc.held,
      freeMonthly: s.freeMonthlyCredits,
      creditsPerUsd: s.creditsPerUsd,
      paused: s.paused,
      isAdmin: this.admins.has(userId),
      daySpentUsd: this.counter(userId, "day").spent,
      dayLimitUsd: s.userDailyLimitUsd,
      monthSpentUsd: this.counter(userId, "month").spent,
      monthLimitUsd: s.userMonthlyLimitUsd,
    };
  }

  /** Platform spend so far (for the demo-mode dashboard). */
  platformSpend() {
    return { day: { ...this.counter(PLATFORM, "day") }, month: { ...this.counter(PLATFORM, "month") } };
  }
}
