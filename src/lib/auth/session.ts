import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { demoSessionSecret, isDemoMode } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DemoRepository } from "@/lib/data/demo-repository";
import { SupabaseRepository } from "@/lib/data/supabase-repository";
import type { DataRepository } from "@/lib/data/repository";
import type { AppUser } from "@/lib/data/types";
import { DEMO_COOKIE, verifyDemoSession } from "./demo-session";

type SessionContext = { user: AppUser; repo: DataRepository };

/** Resolves the signed-in user once per request (memoised with React cache). */
export const getSession = cache(async (): Promise<SessionContext | null> => {
  if (isDemoMode()) {
    const jar = await cookies();
    const payload = await verifyDemoSession(jar.get(DEMO_COOKIE)?.value, demoSessionSecret());
    if (!payload) return null;
    return {
      user: { id: payload.uid, email: null, isDemo: true },
      repo: new DemoRepository(payload.uid, payload.name),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return {
    user: { id: data.user.id, email: data.user.email ?? null, isDemo: false },
    repo: new SupabaseRepository(supabase, data.user.id),
  };
});

/** For pages/actions behind auth. Redirects to /login when signed out. */
export async function requireSession(): Promise<SessionContext> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}
