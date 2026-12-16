import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { AIConnectionTest } from "@/components/settings/ai-status";
import { SettingsForm } from "@/components/settings/settings-form";
import { Badge, Panel, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { runtimeModeSummary } from "@/lib/config/env";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { user, repo } = await requireSession();
  const profile = await repo.getProfile();
  const mode = runtimeModeSummary();

  return (
    <>
      <PageHeader kicker="Account" title="Settings" description="Your profile, reading preferences and system status." />
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <SettingsForm displayName={profile.displayName} settings={profile.settings} />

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
                {mode.aiProvider === "mock" ? (
                  <Badge tone="gold">Demo storyteller</Badge>
                ) : (
                  <Badge tone="success">{mode.aiModel}</Badge>
                )}
              </Row>
              <Row label="Artwork">
                {mode.imageProvider === "mock" ? <Badge tone="gold">Demo art</Badge> : <Badge tone="success">{mode.imageProvider}</Badge>}
              </Row>
            </dl>
            <AIConnectionTest />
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
