import type { Metadata } from "next";
import { AudioSettingsPanel } from "@/components/audio/audio-settings-panel";
import { PageHeader } from "@/components/layout/page-header";
import { SettingsForm } from "@/components/settings/settings-form";
import { Badge, Panel, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { isDemoMode } from "@/lib/config/env";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { user, repo } = await requireSession();
  const profile = await repo.getProfile();

  return (
    <>
      <PageHeader kicker="Account" title="Settings" description="Your profile, reading preferences and sound." />
      <div className="space-y-8">
        <Panel className="p-6" data-testid="account">
          <SectionHeader kicker="Account" title="Sign-in" />
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <Detail label="Email">{user.email ?? "—"}</Detail>
            <Detail label="Member since">{new Date(profile.createdAt).toLocaleDateString()}</Detail>
            <Detail label="Your data">{isDemoMode() ? <Badge tone="gold">Demo store</Badge> : <Badge tone="success">Saved online</Badge>}</Detail>
          </dl>
        </Panel>
        <SettingsForm displayName={profile.displayName} settings={profile.settings} />
        <Panel className="scroll-mt-24 p-6" id="audio">
          <SectionHeader kicker="Audio" title="Sound and music" />
          <p className="-mt-2 mb-5 text-sm text-ink-muted">Changes apply immediately and are saved to your account, so they follow you to every story and device.</p>
          <AudioSettingsPanel />
        </Panel>
      </div>
    </>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-4 sm:block">
      <dt className="shrink-0 text-ink-muted sm:mb-1">{label}</dt>
      <dd className="truncate text-ink">{children}</dd>
    </div>
  );
}
