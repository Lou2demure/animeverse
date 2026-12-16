import { NextResponse } from "next/server";
import { runtimeModeSummary } from "@/lib/config/env";

export const dynamic = "force-dynamic";

/** Public liveness + configuration summary (never includes secrets). */
export function GET() {
  return NextResponse.json({ ok: true, ...runtimeModeSummary() });
}
