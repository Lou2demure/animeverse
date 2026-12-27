import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { env, isDemoMode, runtimeModeSummary } from "@/lib/config/env";

export const dynamic = "force-dynamic";

/**
 * One table (or function) introduced by each migration, newest last. A
 * missing one means the live database is behind the code.
 */
const SCHEMA_PROBES: { migration: string; table: string; columns?: string }[] = [
  { migration: "20261216000001_foundation", table: "story_sessions" },
  { migration: "20261216000004_user_uploaded_visuals", table: "scenario_locations" },
  { migration: "20261216000006_asset_packs", table: "asset_packs" },
  { migration: "20261216000010_branch_from_turn", table: "story_turn_states" },
  { migration: "20261216000012_story_endings", table: "story_sessions", columns: "ending" },
  { migration: "20261216000013_story_saves", table: "story_saves" },
  { migration: "20261216000014_memory_consolidation", table: "character_memories", columns: "superseded_turn" },
  { migration: "20261216000015_character_agendas", table: "character_states", columns: "whereabouts" },
  { migration: "20261217000021_ai_cost_controls", table: "ai_settings", columns: "platform_paused" },
  { migration: "20261217000023_audio", table: "audio_assets" },
  { migration: "20261217000023_audio", table: "scenario_locations", columns: "audio" },
  { migration: "20261218000024_character_voices", table: "audio_assets", columns: "character_id, voice_emotion" },
  { migration: "20261223000025_story_scripts", table: "story_scripts" },
  { migration: "20261226000028_story_thumbnails", table: "story_scripts", columns: "thumbnail_path" },
];

/**
 * Public liveness + configuration summary (never includes secrets).
 * `?deep=1` also checks that the database has every migration applied.
 */
export async function GET(req: NextRequest) {
  const summary = { ok: true, ...runtimeModeSummary() };
  if (req.nextUrl.searchParams.get("deep") !== "1") return NextResponse.json(summary);
  if (isDemoMode()) return NextResponse.json({ ...summary, schema: "demo store (no database)" });

  const e = env();
  const db = createClient(e.NEXT_PUBLIC_SUPABASE_URL!, e.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const missing: string[] = [];
  for (const probe of SCHEMA_PROBES) {
    // Anonymous requests see no rows (RLS), but a missing table is an error.
    const { error } = await db.from(probe.table).select(probe.columns ?? "*", { head: true, count: "exact" }).limit(0);
    if (error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "42703" || /does not exist|Could not find the table|column .* not exist/i.test(error.message))) {
      missing.push(probe.migration);
    } else if (error && error.code !== "42501") {
      return NextResponse.json({ ...summary, ok: false, schema: `check failed: ${error.message}` }, { status: 503 });
    }
  }
  return missing.length
    ? NextResponse.json({ ...summary, ok: false, schema: "behind", missingMigrations: missing }, { status: 503 })
    : NextResponse.json({ ...summary, schema: "up to date" });
}
