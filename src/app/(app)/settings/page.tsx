import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AIConnectionTest } from "@/components/settings/ai-status";
import { SettingsForm } from "@/components/settings/settings-form";
import { Badge, Panel, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { env, runtimeModeSummary } from "@/lib/config/env";
import { storytellerFor, storytellerOptions, usageStore } from "@/lib/ai";
import { ONE_DAY_MS } from "@/lib/ai/usage";

const TASK_LABEL: Record<string, string> = {
  narrate_turn: "Story turns",
  consolidate_memories: "Memory upkeep",
  analyze_reference_image: "Image descriptions",
  ping: "Connection tests",
};

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { user, repo } = await requireSession();
  const profile = await repo.getProfile();
  const mode = runtimeModeSummary();
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const [usage, today] = await Promise.all([
    usageStore().summary(user.id, monthStart).catch(() => null),
    usageStore().countSince(user.id, ONE_DAY_MS).catch(() => null),
  ]);
  const dailyLimit = env().AI_DAILY_LIMIT_PER_USER;
  const storytellers = storytellerOptions();
  const active = storytellerFor(profile.settings);

  return (
    <>
      <PageHeader kicker="Account" title="Settings" description="Your profile, reading preferences and system status." />
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <SettingsForm displayName={profile.displayName} settings={profile.settings} storytellers={storytellers} />

        <aside className="space-y-6">
          <Panel className="p-6">
            <SectionHeader kicker="Account" title="Sign-in" />
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-muted">Email</dt>
                <dd className="truncate text-ink">{user.email ?? "—"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-muted">Member since</dt>
                <dd className="text-ink">{new Date(profile.createdAt).toLocaleDateString()}</dd>
              </div>
            </dl>
          </Panel>

          <Panel className="p-6">
            <SectionHeader kicker="System" title="Engine status" />
            <dl className="mb-5 space-y-2 text-sm">
              <Row label="Data">
                {mode.demoMode ? <Badge tone="gold">Demo store</Badge> : <Badge tone="success">Supabase</Badge>}
              </Row>
              <Row label="Story AI">
                {active === "mock" ? (
                  <Badge tone="gold">Demo storyteller</Badge>
                ) : active === "local" ? (
                  <Badge tone={storytellers.local.available ? "success" : "danger"}>
                    {storytellers.local.available ? `Local · ${storytellers.local.model} · free` : "Local (not set up)"}
                  </Badge>
                ) : (
                  <Badge tone={storytellers.claude.available ? "success" : "danger"}>
                    {storytellers.claude.available ? storytellers.claude.model : "Claude (not set up)"}
                  </Badge>
                )}
              </Row>
              <Row label="Artwork">
                <Badge tone="violet">Your uploads</Badge>
              </Row>
            </dl>
            <AIConnectionTest />
          </Panel>

          <Panel className="p-6" data-testid="ai-usage">
            <SectionHeader kicker="Usage" title="AI this month" />
            {usage === null ? (
              <p className="text-sm text-ink-faint">Usage couldn&rsquo;t be loaded right now.</p>
            ) : (
              <>
                <p className="mb-3 text-sm text-ink-muted">
                  Last 24 hours: <span className="text-ink">{today ?? "?"}</span> of {dailyLimit} paid AI calls
                </p>
                <p className="mb-3 text-xs text-ink-faint">Calls to a local model are free and don&rsquo;t count toward the limit.</p>
                {usage.length ? (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-ink-faint">
                        <th className="font-normal">Task</th>
                        <th className="text-right font-normal">Calls</th>
                        <th className="text-right font-normal">Tokens</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usage.map((u) => (
                        <tr key={u.task}>
                          <td className="py-0.5 text-ink">{TASK_LABEL[u.task] ?? u.task}</td>
                          <td className="text-right text-ink-muted">
                            {u.calls}
                            {u.failures > 0 && <span className="text-danger"> ({u.failures} failed)</span>}
                          </td>
                          <td className="text-right text-ink-muted">{(u.inputTokens + u.outputTokens).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="text-sm text-ink-faint">No AI calls yet this month.</p>
                )}
              </>
            )}
          </Panel>
        </aside>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-ink-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
