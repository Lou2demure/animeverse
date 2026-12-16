import Link from "next/link";
import { FlaskConical, LogOut, Settings } from "lucide-react";
import { signOutAction } from "@/lib/auth/actions";
import { Badge } from "@/components/ui/panel";
import { BottomNav, SideNav } from "./app-nav";
import { Logo } from "./logo";

type Mode = { demoMode: boolean; aiProvider: string };

function Avatar({ name }: { name: string }) {
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-accent to-violet font-display text-sm font-bold text-white">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function SignOutButton({ compact = false }: { compact?: boolean }) {
  return (
    <form action={signOutAction}>
      <button
        type="submit"
        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-ink-muted transition hover:bg-line hover:text-ink"
        aria-label="Sign out"
      >
        <LogOut className="h-4 w-4" />
        {!compact && "Sign out"}
      </button>
    </form>
  );
}

export function AppShell({
  displayName,
  mode,
  children,
}: {
  displayName: string;
  mode: Mode;
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-h-dvh">
      {/* ambient glow */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-0 bg-[radial-gradient(60rem_40rem_at_85%_-10%,var(--accent-soft),transparent),radial-gradient(50rem_30rem_at_-10%_110%,rgb(157_140_255/0.12),transparent)]"
      />

      {/* desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-line bg-bg-elevated/60 px-4 py-6 backdrop-blur-xl lg:flex">
        <Logo className="mb-8 px-2" />
        <SideNav />
        <div className="mt-auto space-y-3">
          {mode.demoMode && <DemoNotice />}
          <div className="flex items-center gap-3 rounded-xl border border-line p-2.5">
            <Avatar name={displayName} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-ink">{displayName}</p>
              <p className="text-[11px] text-ink-faint">{mode.demoMode ? "Demo player" : "Signed in"}</p>
            </div>
            <SignOutButton compact />
          </div>
        </div>
      </aside>

      {/* mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg/80 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Logo compact />
        <div className="flex items-center gap-1">
          {mode.demoMode && (
            <Badge tone="gold" title="Demo mode: local data, demo AI">
              Demo
            </Badge>
          )}
          <Link href="/settings" aria-label="Settings" className="rounded-lg p-2 text-ink-muted hover:text-ink">
            <Settings className="h-5 w-5" />
          </Link>
          <SignOutButton compact />
        </div>
      </header>

      <main className="relative z-10 px-4 pb-28 pt-6 sm:px-8 lg:ml-64 lg:pb-12 lg:pt-10">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>

      <BottomNav />
    </div>
  );
}

function DemoNotice() {
  return (
    <div className="rounded-xl border border-gold/30 bg-gold/10 p-3 text-xs leading-relaxed text-ink-muted">
      <p className="mb-1 flex items-center gap-1.5 font-medium text-gold">
        <FlaskConical className="h-3.5 w-3.5" /> Demo mode
      </p>
      Data is stored on this server only and AI replies come from the demo storyteller. Add Supabase and Anthropic keys
      to go live.
    </div>
  );
}
