import { AppShell } from "@/components/layout/app-shell";
import { AudioRoot } from "@/components/audio/audio-root";
import { requireSession } from "@/lib/auth/session";
import { runtimeModeSummary } from "@/lib/config/env";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { repo } = await requireSession();
  const profile = await repo.getProfile();
  const mode = runtimeModeSummary();
  return (
    <AppShell displayName={profile.displayName} mode={mode}>
      <AudioRoot settings={profile.settings.audio} />
      {children}
    </AppShell>
  );
}
