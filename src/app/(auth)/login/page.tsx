import type { Metadata } from "next";
import { DemoEntryForm, SignInForm } from "@/components/auth/auth-forms";
import { Badge, Panel } from "@/components/ui/panel";
import { isDemoMode } from "@/lib/config/env";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" ? sp.next : undefined;
  const confirmError = sp.error === "confirm";
  const demo = isDemoMode();

  return (
    <Panel ornate className="p-8">
      <h1 className="font-display text-2xl font-semibold">{demo ? "Enter the demo" : "Welcome back"}</h1>
      {demo ? (
        <>
          <p className="mb-6 mt-2 text-sm text-ink-muted">
            Supabase isn&apos;t configured, so Animeverse is running in <Badge tone="gold">demo mode</Badge>. Your data is
            stored locally on this server and AI replies come from the built-in demo storyteller.
          </p>
          <DemoEntryForm next={next} />
        </>
      ) : (
        <>
          <p className="mb-6 mt-2 text-sm text-ink-muted">Sign in to continue your stories.</p>
          {confirmError && (
            <p role="alert" className="mb-4 rounded-xl bg-danger/15 px-4 py-3 text-sm text-danger">
              That confirmation link is invalid or expired. Try signing in, or sign up again.
            </p>
          )}
          <SignInForm next={next} />
        </>
      )}
    </Panel>
  );
}
