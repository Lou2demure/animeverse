import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignUpForm } from "@/components/auth/auth-forms";
import { Panel } from "@/components/ui/panel";
import { isDemoMode } from "@/lib/config/env";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage() {
  if (isDemoMode()) redirect("/login");
  return (
    <Panel ornate className="p-8">
      <h1 className="font-display text-2xl font-semibold">Create your account</h1>
      <p className="mb-6 mt-2 text-sm text-ink-muted">Your characters, worlds and saves stay private to you.</p>
      <SignUpForm />
    </Panel>
  );
}
