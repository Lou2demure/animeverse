import "server-only";
import { registerBatchHandler } from "@/lib/ai/batch";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { consolidationSchema } from "./consolidate";

/**
 * Batched memory consolidation. The turn saves a plain digest of the merged
 * memories at once (free); the Batch API's summary replaces it later, at half
 * price. If the player branched or the summary changed meanwhile, the result
 * is dropped (the digest stays, which is accurate, just plainer).
 */
export type ConsolidationJob = { sessionId: string; firstMemoryId: string; digest: string };

registerBatchHandler("consolidate_memories", consolidationSchema, async (payload, data) => {
  const p = payload as ConsolidationJob;
  const summary = data.summary.trim().slice(0, 900);
  if (!summary) return;
  const db = await createSupabaseServerClient();
  const { data: merged } = await db
    .from("character_memories")
    .select("superseded_by")
    .eq("id", p.firstMemoryId)
    .eq("session_id", p.sessionId)
    .maybeSingle();
  if (!merged?.superseded_by) return;
  const { data: current } = await db.from("character_memories").select("keywords").eq("id", merged.superseded_by).maybeSingle();
  const keywords = [...new Set([...data.keywords.map((k) => k.toLowerCase().trim()).filter(Boolean), ...((current?.keywords as string[]) ?? [])])].slice(0, 12);
  const { error } = await db
    .from("character_memories")
    .update({ content: summary, keywords })
    .eq("id", merged.superseded_by)
    .eq("content", p.digest);
  if (error) throw new Error(error.message);
});
