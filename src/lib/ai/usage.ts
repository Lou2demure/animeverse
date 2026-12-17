import type { AIRequestLog } from "./orchestrator";

/**
 * Where AI usage is counted, for quotas and the usage page. The Supabase
 * store counts rows in ai_requests (shared by every server instance); the
 * memory store is for demo mode and tests.
 */
export type UsageRow = { task: string; calls: number; failures: number; inputTokens: number; outputTokens: number };

export interface UsageStore {
  /** Paid model calls (not rate-limited attempts, not free local calls) by this user since `sinceMs` ago. */
  countSince(userId: string, sinceMs: number): Promise<number>;
  summary(userId: string, since: Date): Promise<UsageRow[]>;
}

const DAY = 24 * 60 * 60 * 1000;

export class MemoryUsageStore implements UsageStore {
  private readonly entries = new Map<string, { at: number; log: AIRequestLog }[]>();
  constructor(private readonly now: () => number = Date.now) {}

  record(log: AIRequestLog) {
    if (!log.ownerId || log.status === "rate_limited") return;
    const t = this.now();
    // Keep 31 days: enough for "this month" and the daily quota.
    const list = (this.entries.get(log.ownerId) ?? []).filter((e) => t - e.at < 31 * DAY);
    list.push({ at: t, log });
    this.entries.set(log.ownerId, list);
  }

  async countSince(userId: string, sinceMs: number) {
    const t = this.now();
    return (this.entries.get(userId) ?? []).filter((e) => t - e.at < sinceMs && e.log.provider !== "local").length;
  }

  async summary(userId: string, since: Date) {
    const rows = new Map<string, UsageRow>();
    for (const { at, log } of this.entries.get(userId) ?? []) {
      if (at < since.getTime()) continue;
      const r = rows.get(log.task) ?? { task: log.task, calls: 0, failures: 0, inputTokens: 0, outputTokens: 0 };
      r.calls++;
      if (log.status !== "ok") r.failures++;
      r.inputTokens += log.usage?.inputTokens ?? 0;
      r.outputTokens += log.usage?.outputTokens ?? 0;
      rows.set(log.task, r);
    }
    return [...rows.values()].sort((a, b) => b.calls - a.calls);
  }
}

export const ONE_DAY_MS = DAY;
