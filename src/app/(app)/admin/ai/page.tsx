import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CreditsEditor, PauseControl, PriceEditor, SettingsEditor } from "@/components/admin/ai-admin-forms";
import { PageHeader } from "@/components/layout/page-header";
import { Badge, Panel, SectionHeader } from "@/components/ui/panel";
import { getAdminOverview, isAIAdmin, savingsOf } from "@/lib/ai/admin";
import { taskConfig } from "@/lib/ai/model-config";
import { AI_TASKS } from "@/lib/ai/types";
import { requireSession } from "@/lib/auth/session";
import { env } from "@/lib/config/env";

export const metadata: Metadata = { title: "AI costs" };

const usd = (n: number, digits = 2) => `$${n.toFixed(n !== 0 && Math.abs(n) < 0.01 ? 4 : digits)}`;
const int = (n: number) => Math.round(n).toLocaleString();

export default async function AICostDashboard() {
  const { user } = await requireSession();
  if (!(await isAIAdmin(user.id))) notFound();
  const o = await getAdminOverview(30);
  const s = o.settings;
  const savings = savingsOf(o);
  const remaining = Math.max(0, s.monthly_budget_usd - o.month.spent_usd - o.month.held_usd);
  const monthPct = s.monthly_budget_usd > 0 ? Math.min(100, (o.month.spent_usd / s.monthly_budget_usd) * 100) : 0;
  const maxDay = Math.max(s.daily_budget_usd, ...o.daily.map((d) => d.spent_usd), 0.0001);
  const tasks = AI_TASKS.map((task) => ({ task, current: taskConfig(task).model }));
  const totalSaved = savings.cacheUsd + savings.batchUsd + savings.routingUsd;

  return (
    <>
      <PageHeader
        kicker="Admin"
        title="AI costs"
        description="What hosted AI costs you this month, who and what drives it, and the controls that keep it bounded. Own-key and local AI never touch this budget."
      />

      <Panel className="mb-8 flex flex-wrap items-center justify-between gap-4 p-5" data-testid="ai-status">
        <div className="flex items-center gap-3">
          <span className="text-sm text-ink-muted">Hosted AI</span>
          {s.platform_paused ? <Badge tone="danger">Paused</Badge> : <Badge tone="success">Running</Badge>}
        </div>
        <PauseControl paused={s.platform_paused} reason={s.pause_reason} />
      </Panel>

      <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="ai-kpis">
        <Tile label="Hosted spend this month" value={usd(o.month.spent_usd)} sub={`${monthPct.toFixed(0)}% of ${usd(s.monthly_budget_usd)} budget`} />
        <Tile label="Remaining monthly budget" value={usd(remaining)} sub={o.month.held_usd > 0 ? `${usd(o.month.held_usd)} held by calls in flight` : "Nothing in flight"} />
        <Tile label="Hosted spend today" value={usd(o.today.spent_usd)} sub={`of ${usd(s.daily_budget_usd)} daily budget · ${int(o.today.requests)} calls`} />
        <Tile label="Measured savings this month" value={usd(totalSaved)} sub={`cache ${usd(savings.cacheUsd)} · cheaper models ${usd(savings.routingUsd)} · batch ${usd(savings.batchUsd)}`} />
        <Tile label="Output tokens generated" value={int(o.totals.output_tokens)} sub={`${int(o.totals.input_tokens)} uncached input tokens`} />
        <Tile
          label="Cache hit rate"
          value={`${(savings.cacheHitRate * 100).toFixed(1)}%`}
          sub={`${int(o.totals.cache_read_tokens)} read · ${int(o.totals.cache_creation_tokens)} written`}
        />
        <Tile label="Requests this month" value={int(o.totals.requests)} sub={`${int(o.totals.failed)} failed · ${int(o.totals.rejected)} refused by limits`} />
        <Tile label="All AI cost (any payer)" value={usd(o.totals.cost_usd)} sub={`hosted ${usd(o.totals.platform_cost_usd)}; the rest is players' own keys`} />
      </div>

      <div className="mb-8 grid gap-8 xl:grid-cols-2">
        <Panel className="p-6">
          <SectionHeader kicker="Last 30 days" title="Daily hosted spend" />
          {o.daily.length ? (
            <div>
              <div className="flex h-40 items-end gap-[2px]" role="img" aria-label="Daily hosted spend bars; values in the table below">
                {o.daily.map((d) => (
                  <div key={d.day} className="group relative flex h-full flex-1 items-end">
                    <div
                      className="w-full rounded-t-[4px] bg-accent"
                      style={{ height: `${Math.max(2, (d.spent_usd / maxDay) * 100)}%` }}
                      title={`${d.day}: ${usd(d.spent_usd)} · ${d.requests} calls`}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-ink-faint">
                <span>{o.daily[0]?.day}</span>
                <span>daily budget {usd(s.daily_budget_usd)} = top of chart</span>
                <span>{o.daily.at(-1)?.day}</span>
              </div>
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-ink-muted">Show as table</summary>
                <Table head={["Day", "Spend", "Calls"]} rows={o.daily.map((d) => [d.day, usd(d.spent_usd), int(d.requests)])} />
              </details>
            </div>
          ) : (
            <p className="text-sm text-ink-faint">No hosted spend yet.</p>
          )}
        </Panel>

        <Panel className="p-6">
          <SectionHeader kicker="This month" title="By access mode" />
          <Table
            head={["Mode", "Calls", "Cost", "Output tokens"]}
            rows={o.by_mode.map((m) => [MODE_LABEL[m.mode] ?? m.mode, int(m.requests), usd(m.cost_usd), int(m.output_tokens)])}
            empty="No AI calls yet."
          />
          <p className="mt-3 text-xs text-ink-faint">Own-key cost is what the player&rsquo;s Anthropic account was billed, shown for reference only.</p>
        </Panel>
      </div>

      <div className="mb-8 grid gap-8 xl:grid-cols-2">
        <Panel className="p-6" data-testid="top-users">
          <SectionHeader kicker="This month" title="Costliest players" />
          <Table
            head={["Player", "Calls", "Hosted cost", "All cost", "Credits left"]}
            rows={o.top_users.map((u) => [
              u.display_name || u.email || u.user_id.slice(0, 8),
              int(u.requests),
              usd(u.platform_cost_usd),
              usd(u.cost_usd),
              u.free_balance === null ? "—" : int((u.free_balance ?? 0) + (u.paid_balance ?? 0)),
            ])}
            empty="No players have used AI yet."
          />
        </Panel>
        <Panel className="p-6">
          <SectionHeader kicker="This month" title="Most expensive scenarios" />
          <Table head={["Scenario", "Calls", "Cost"]} rows={o.top_scenarios.map((x) => [x.title, int(x.requests), usd(x.cost_usd)])} empty="No story turns yet." />
        </Panel>
      </div>

      <div className="mb-8 grid gap-8 xl:grid-cols-2">
        <Panel className="p-6">
          <SectionHeader kicker="This month" title="Models" />
          <Table
            head={["Model", "Calls", "Cost", "Output tokens", "Cache read"]}
            rows={o.by_model.map((m) => [m.model, int(m.requests), usd(m.cost_usd), int(m.output_tokens), int(m.cache_read_tokens)])}
            empty="No model calls yet."
          />
        </Panel>
        <Panel className="p-6">
          <SectionHeader kicker="This month" title="Tasks" />
          <Table
            head={["Task", "Calls", "Cost", "Avg output", "Cache read share"]}
            rows={o.by_task.map((t) => [
              t.task,
              int(t.requests),
              usd(t.cost_usd),
              int(t.avg_output_tokens ?? 0),
              t.input_tokens + t.cache_read_tokens ? `${((t.cache_read_tokens / (t.input_tokens + t.cache_read_tokens)) * 100).toFixed(0)}%` : "—",
            ])}
            empty="No tasks yet."
          />
        </Panel>
      </div>

      <div className="mb-8 grid gap-8 xl:grid-cols-[2fr_1fr]">
        <SettingsEditor
          settings={s}
          tasks={tasks}
          defaults={`Main model: ${env().AI_MODEL}. Background tasks: ${env().AI_BACKGROUND_MODEL}.`}
        />
        <div className="space-y-8">
          <CreditsEditor />
          <Panel className="p-6">
            <SectionHeader kicker="Alerts" title="Spending alerts" />
            <Table
              head={["When", "Budget", "Threshold", "Spent"]}
              rows={o.alerts.map((a) => [new Date(a.fired_at).toLocaleString(), `${a.period_kind} ${usd(a.budget_usd)}`, `${a.threshold}%`, usd(a.spent_usd)])}
              empty="No alerts have fired."
            />
            <p className="mt-3 text-xs text-ink-faint">
              {env().AI_ALERT_WEBHOOK_URL ? "Alerts are also posted to your webhook." : "Set AI_ALERT_WEBHOOK_URL to get alerts in Slack or Discord."}
            </p>
          </Panel>
        </div>
      </div>

      <Panel className="mb-8 p-6">
        <SectionHeader kicker="Pricing" title="Model prices (USD per million tokens)" />
        <Table
          head={["Provider", "Model", "Input", "Output", "Cache read", "Cache write"]}
          rows={o.prices.map((p) => [p.provider, p.model, p.input_usd_per_mtok, p.output_usd_per_mtok, p.cache_read_usd_per_mtok, p.cache_write_usd_per_mtok].map(String))}
        />
        <PriceEditor />
      </Panel>
    </>
  );
}

const MODE_LABEL: Record<string, string> = { platform: "Hosted (your account)", byok: "Players' own keys", local: "Local models", mock: "Demo", unknown: "Before cost tracking" };

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Panel className="p-5">
      <p className="text-xs uppercase tracking-[0.2em] text-ink-faint">{label}</p>
      <p className="mt-2 text-3xl text-ink">{value}</p>
      <p className="mt-1 text-xs text-ink-muted">{sub}</p>
    </Panel>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: string[][]; empty?: string }) {
  if (!rows.length) return <p className="text-sm text-ink-faint">{empty ?? "Nothing yet."}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-faint">
            {head.map((h, i) => (
              <th key={h} className={`pb-2 font-normal ${i ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line">
              {r.map((c, j) => (
                <td key={j} className={`py-1.5 ${j ? "text-right text-ink-muted" : "text-ink"}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
