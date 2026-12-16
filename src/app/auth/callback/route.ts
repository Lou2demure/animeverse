import { NextResponse, type NextRequest } from "next/server";
import { isDemoMode } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Supabase email-confirmation / OAuth redirect target. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  if (code && !isDemoMode()) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/home", url.origin));
  }
  return NextResponse.redirect(new URL("/login?error=confirm", url.origin));
}
