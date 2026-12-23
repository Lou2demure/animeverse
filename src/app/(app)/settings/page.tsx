import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { OwnKeyPanel } from "@/components/settings/own-key-panel";
import { SettingsForm } from "@/components/settings/settings-form";
import { AudioSettingsPanel } from "@/components/audio/audio-settings-panel";
import { Badge, Panel, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { isDemoMode, runtimeModeSummary } from "@/lib/config/env";
import { costGuard, storytellerFor, storytellerOptions, usageStore } from "@/lib/ai";
import { listCredentials } from "@/lib/ai/credentials";
import Link from "next/link";

const TASK_LABEL: Record<string, string> = {
  analyze_reference_image: "Image descriptions",
  // Only in the history of past months.
  narrate_turn: "Story turns (retired)",
  consolidate_memories: "Memory upkeep (retired)",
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
  const storytellers = storytellerOptions();
  const [usage, credits, keys] = await Promise.all([
    usageStore().summary(user.id, monthStart).catch(() => null),
    costGuard().credits(user.id).catch((err) => {
      console.error("[settings] credits unavailable", err);
      return null;
    }),
    storytellers.byok.available ? listCredentials(user.id).catch(() => []) : Promise.resolve([]),
  ]);
  const ownKey = keys.find((k) => k.provider === "anthropic") ?? null;
  const active = storytellerFor(profile.settings);
  const showAdmin = credits?.isAdmin || isDemoMode();

  return (
    <>
      <PageHeader kicker="Account" title="Settings" description="Your profile, reading preferences and system status." />
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="space-y-8">
          <SettingsForm displayName={profile.displayName} settings={profile.settings} storytellers={storytellers} hasOwnKey={!!ownKey} />
          <Panel className="scroll-mt-24 p-6" id="audio">
            <SectionHeader kicker="Audio" title="Sound and music" />
            <p className="-mt-2 mb-5 text-sm text-ink-muted">Changes apply immediately and are saved to your account, so they follow you to every story and device.</p>
            <AudioSettingsPanel />
          </Panel>
          <OwnKeyPanel enabled={storytellers.byok.available} hint={ownKey?.hint ?? null} />
        </div>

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
            <dl className="space-y-2 text-sm">
              <Row label="Data">
                {mode.demoMode ? <Badge tone="gold">Demo store</Badge> : <Badge tone="success">Supabase</Badge>}
              </Row>
              <Row label="Stories">
                <Badge tone="success">No AI needed</Badge>
              </Row>
              <Row label="Image descriptions">
                {active === "mock" ? (
                  <Badge tone="gold">Demo</Badge>
                ) : active === "byok" ? (
                  <Badge tone={ownKey ? "success" : "danger"}>{ownKey ? `Your key · ${storytellers.byok.model}` : "Your key (none saved)"}</Badge>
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
          </Panel>

          <Panel className="p-6" data-testid="ai-credits">
            <SectionHeader kicker="Image descriptions" title="Your AI credits" />
            {credits === null ? (
              <p className="text-sm text-ink-faint">Credits couldn&rsquo;t be loaded right now.</p>
            ) : (
              <>
                <p className="text-3xl text-ink" data-testid="credit-balance">
                  {Math.max(0, credits.free + credits.paid - credits.held).toLocaleString()}
                  <span className="ml-2 text-sm text-ink-muted">credits</span>
                </p>
                <p className="mt-1 text-xs text-ink-faint">
                  {credits.free.toLocaleString()} free this month (of {credits.freeMonthly.toLocaleString()}) ·{" "}
                  {credits.paid.toLocaleString()} bought or granted
                </p>
                <p className="mt-3 text-sm text-ink-muted">
                  Only &ldquo;Describe with AI&rdquo; with hosted Claude uses credits: about {credits.creditsPerUsd.toLocaleString()} credits per US dollar
                  of model cost. Your own API key and local models don&rsquo;t use credits.
                </p>
                <dl className="mt-3 space-y-1 text-xs text-ink-muted">
                  <Row label="Today">
                    ${credits.daySpentUsd.toFixed(3)} of ${credits.dayLimitUsd.toFixed(2)}
                  </Row>
                  <Row label="This month">
                    ${credits.monthSpentUsd.toFixed(3)} of ${credits.monthLimitUsd.toFixed(2)}
                  </Row>
                </dl>
                {credits.paused && <p className="mt-3 text-sm text-danger">AI image descriptions are paused right now.</p>}
                {showAdmin && (
                  <Link href="/admin/ai" className="mt-4 inline-block text-sm text-accent underline">
                    AI cost dashboard
                  </Link>
                )}
              </>
            )}
          </Panel>

          <Panel className="p-6" data-testid="ai-usage">
            <SectionHeader kicker="Usage" title="AI image descriptions this month" />
            {usage === null ? (
              <p className="text-sm text-ink-faint">Usage couldn&rsquo;t be loaded right now.</p>
            ) : (
              <>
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
