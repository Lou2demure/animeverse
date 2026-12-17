"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { adjustCredits, isAIAdmin, updateAdminSettings, upsertPrice, type AdminSettings } from "@/lib/ai/admin";
import { AI_TASKS } from "@/lib/ai/types";

export type AdminActionState = { ok?: boolean; error?: string; message?: string } | undefined;

async function requireAdmin() {
  const { user } = await requireSession();
  // Postgres checks again in every admin function; this just fails early.
  if (!(await isAIAdmin(user.id))) throw new Error("Admins only.");
}

function done(message: string): AdminActionState {
  revalidatePath("/admin/ai");
  return { ok: true, message };
}

function failed(err: unknown): AdminActionState {
  console.error("[admin/ai]", err);
  return { error: err instanceof Error ? err.message : "Something went wrong." };
}

export async function setPausedAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  try {
    await requireAdmin();
    const paused = form.get("paused") === "true";
    await updateAdminSettings({ platform_paused: paused, pause_reason: paused ? String(form.get("reason") ?? "").slice(0, 200) || null : null });
    return done(paused ? "Hosted AI is paused. Own keys, local models and the rest of the site keep working." : "Hosted AI is running again.");
  } catch (err) {
    return failed(err);
  }
}

const money = z.coerce.number().min(0).max(100_000);
const settingsSchema = z.object({
  daily_budget_usd: money,
  monthly_budget_usd: money,
  user_daily_limit_usd: money,
  user_monthly_limit_usd: money,
  user_daily_request_limit: z.coerce.number().int().min(0).max(100_000),
  credits_per_usd: z.coerce.number().int().min(1).max(1_000_000),
  free_monthly_credits: z.coerce.number().int().min(0).max(100_000_000),
  rate_limit_per_minute: z.coerce.number().int().min(1).max(1000),
  max_concurrent_per_user: z.coerce.number().int().min(1).max(50),
  max_output_tokens: z.coerce.number().int().min(256).max(128_000),
  alert_thresholds: z
    .string()
    .transform((s) => s.split(/[\s,]+/).filter(Boolean).map(Number))
    .pipe(z.array(z.number().int().min(1).max(1000)).max(10)),
  batch_background: z.literal("on").optional(),
});

export async function saveSettingsAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  try {
    await requireAdmin();
    const parsed = settingsSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: z.prettifyError(parsed.error) };
    const routing: Record<string, string> = {};
    for (const task of AI_TASKS) {
      const model = String(form.get(`route_${task}`) ?? "").trim();
      if (model) {
        if (!/^[a-z0-9][a-z0-9._:-]{1,80}$/i.test(model)) return { error: `"${model}" isn't a valid model id.` };
        routing[task] = model;
      }
    }
    const patch: Partial<AdminSettings> = { ...parsed.data, batch_background: parsed.data.batch_background === "on", model_routing: routing };
    await updateAdminSettings(patch);
    return done("Settings saved. They apply to new requests within 30 seconds.");
  } catch (err) {
    return failed(err);
  }
}

const creditsSchema = z.object({
  user: z.string().trim().min(3).max(200),
  delta: z.coerce.number().int().min(-100_000_000).max(100_000_000).refine((n) => n !== 0, "Enter a non-zero amount"),
  kind: z.enum(["grant", "purchase", "adjust"]),
  note: z.string().trim().max(200).default(""),
});

export async function adjustCreditsAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  try {
    await requireAdmin();
    const parsed = creditsSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: z.prettifyError(parsed.error) };
    const { user, delta, kind, note } = parsed.data;
    await adjustCredits(user, delta, kind, note);
    return done(`${delta > 0 ? "Added" : "Removed"} ${Math.abs(delta).toLocaleString()} credits for ${user}.`);
  } catch (err) {
    return failed(err);
  }
}

const priceSchema = z.object({
  provider: z.string().trim().min(1).max(40),
  model: z.string().trim().min(1).max(80),
  input: z.coerce.number().min(0).max(1000),
  output: z.coerce.number().min(0).max(1000),
  cacheRead: z.coerce.number().min(0).max(1000),
  cacheWrite: z.coerce.number().min(0).max(1000),
});

export async function savePriceAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  try {
    await requireAdmin();
    const parsed = priceSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: z.prettifyError(parsed.error) };
    await upsertPrice(parsed.data);
    return done(`Saved prices for ${parsed.data.model}.`);
  } catch (err) {
    return failed(err);
  }
}
