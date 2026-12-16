"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { demoSessionSecret, isDemoMode } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DEMO_COOKIE, DEMO_COOKIE_MAX_AGE, signDemoSession } from "./demo-session";

export type AuthFormState = { error?: string; message?: string } | undefined;

const credentials = z.object({
  email: z.email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

/** Only allow same-site relative redirects after sign-in. */
function safeNext(raw: FormDataEntryValue | null) {
  const next = typeof raw === "string" ? raw : "";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/home";
}

export async function signInAction(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  if (isDemoMode()) return { error: "Email sign-in is unavailable in demo mode." };
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: error.message };
  redirect(safeNext(form.get("next")));
}

export async function signUpAction(_prev: AuthFormState, form: FormData): Promise<AuthFormState> {
  if (isDemoMode()) return { error: "Sign-up is unavailable in demo mode." };
  const parsed = credentials
    .extend({ displayName: z.string().trim().min(1, "Choose a display name").max(60) })
    .safeParse({
      email: form.get("email"),
      password: form.get("password"),
      displayName: form.get("displayName"),
    });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const origin = (await headers()).get("origin") ?? "";
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { display_name: parsed.data.displayName },
      emailRedirectTo: origin ? `${origin}/auth/callback` : undefined,
    },
  });
  if (error) return { error: error.message };
  if (!data.session) {
    return { message: "Check your inbox to confirm your email, then sign in." };
  }
  redirect("/home");
}

const demoName = z.string().trim().min(1).max(60).catch("Traveler");

export async function enterDemoAction(form: FormData) {
  if (!isDemoMode()) redirect("/login");
  const jar = await cookies();
  const token = await signDemoSession(
    { uid: crypto.randomUUID(), name: demoName.parse(form.get("displayName")), iat: Math.floor(Date.now() / 1000) },
    demoSessionSecret(),
  );
  jar.set(DEMO_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: DEMO_COOKIE_MAX_AGE,
  });
  redirect(safeNext(form.get("next")));
}

export async function signOutAction() {
  if (isDemoMode()) {
    (await cookies()).delete(DEMO_COOKIE);
  } else {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  }
  redirect("/");
}
