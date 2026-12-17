import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { isDemoMode, platformAnthropicKey } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { notifyAlerts } from "./cost/alerts";
import { estimateInputTokens, priceFor, worstCaseCost } from "./cost/prices";
import { costGuard } from "./index";
import { taskConfig } from "./model-config";
import type { AIOrchestrator } from "./orchestrator";
import type { AITask, Usage } from "./types";
import { env } from "@/lib/config/env";

/**
 * Background work through the Message Batches API: half price, results
 * within 24 hours (usually minutes). Used only for work nobody waits on,
 * only for hosted Claude (own keys and local models skip it), and only when
 * an admin turns on "Batch background work".
 *
 * A job is submitted after the turn that needs it, with a reservation held
 * at the batch price. Its result is collected on the player's next turn
 * (they are signed in then, so everything runs as them, under RLS).
 */
type Handler = {
  schema: z.ZodType;
  /** Applies a finished result. Must be safe if the story moved on meanwhile. */
  apply(payload: Record<string, unknown>, data: unknown): Promise<void>;
};

const handlers = new Map<AITask, Handler>();

export function registerBatchHandler<T>(task: AITask, schema: z.ZodType<T>, apply: (payload: Record<string, unknown>, data: T) => Promise<void>) {
  handlers.set(task, { schema, apply: apply as Handler["apply"] });
}

type Job = {
  id: string;
  owner_id: string;
  session_id: string | null;
  task: AITask;
  provider_batch_id: string;
  reservation_id: string;
  payload: Record<string, unknown>;
};

function client() {
  const key = platformAnthropicKey();
  if (!key) throw new Error("No platform Anthropic key");
  return new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 });
}

/** Whether this player's background work should go through the Batch API right now. */
export async function batchingEnabled(ai: AIOrchestrator): Promise<boolean> {
  // Live mode only: results are applied with the player's database session.
  if (isDemoMode() || ai.mode !== "platform" || ai.providerId !== "anthropic" || !platformAnthropicKey()) return false;
  try {
    return (await costGuard().policy()).batchBackground;
  } catch {
    return false;
  }
}

export async function submitBatchJob(opts: {
  userId: string;
  sessionId: string | null;
  task: AITask;
  system: string;
  prompt: string;
  payload: Record<string, unknown>;
}): Promise<boolean> {
  const handler = handlers.get(opts.task);
  if (!handler) throw new Error(`No batch handler for ${opts.task}`);
  const guard = costGuard();
  const policy = await guard.policy();
  const config = taskConfig(opts.task, undefined, { routing: policy.modelRouting, maxOutputTokens: policy.maxOutputTokens });
  const est = worstCaseCost(priceFor("anthropic", config.model, policy.prices), estimateInputTokens(opts.system, [{ role: "user", content: opts.prompt }], 1000), config.maxTokens) / 2;
  const reservation = await guard.reserve({
    userId: opts.userId,
    mode: "platform",
    provider: "anthropic",
    model: config.model,
    task: opts.task,
    sessionId: opts.sessionId,
    estUsd: est,
    batch: true,
  });
  if (!reservation.ok) return false;

  let batchId: string;
  try {
    const batch = await client().messages.batches.create({
      requests: [
        {
          custom_id: "job",
          params: {
            model: config.model,
            max_tokens: config.maxTokens,
            system: opts.system,
            messages: [{ role: "user", content: opts.prompt }],
            output_config: { effort: config.effort, format: zodOutputFormat(handler.schema) },
          },
        },
      ],
    });
    batchId = batch.id;
  } catch (err) {
    await guard.settle({ reservationId: reservation.reservationId, status: "error", model: config.model, attempts: 1, usage: null, latencyMs: 0, error: String(err).slice(0, 300), batch: true });
    throw err;
  }

  const job = { owner_id: opts.userId, session_id: opts.sessionId, task: opts.task, provider_batch_id: batchId, reservation_id: reservation.reservationId, payload: opts.payload };
  const db = await createSupabaseServerClient();
  const { error } = await db.from("ai_batch_jobs").insert(job);
  if (error) throw new Error(`couldn't record batch job: ${error.message}`);
  return true;
}

async function pendingJobs(userId: string): Promise<Job[]> {
  const db = await createSupabaseServerClient();
  const { data, error } = await db
    .from("ai_batch_jobs")
    .select("id, owner_id, session_id, task, provider_batch_id, reservation_id, payload")
    .eq("owner_id", userId)
    .eq("status", "submitted")
    .order("created_at")
    .limit(5);
  if (error) throw new Error(error.message);
  return (data ?? []) as Job[];
}

async function markJob(job: Job, status: "done" | "failed", error: string | null) {
  const db = await createSupabaseServerClient();
  await db.from("ai_batch_jobs").update({ status, error, completed_at: new Date().toISOString() }).eq("id", job.id);
}

/**
 * Collects this player's finished batch jobs (cheap when there are none:
 * one indexed select). Best effort: a failure here never stops a turn.
 */
export async function collectBatchJobs(userId: string): Promise<number> {
  if (isDemoMode() || !platformAnthropicKey()) return 0;
  const jobs = await pendingJobs(userId);
  if (!jobs.length) return 0;
  const guard = costGuard();
  const api = client();
  let applied = 0;
  for (const job of jobs) {
    const batch = await api.messages.batches.retrieve(job.provider_batch_id);
    if (batch.processing_status !== "ended") continue;
    let usage: Usage | null = null;
    let model: string | null = null;
    let status: "ok" | "error" | "invalid_output" = "error";
    let error: string | null = `batch ${batch.request_counts.errored ? "errored" : batch.request_counts.expired ? "expired" : "ended without a result"}`;
    for await (const r of await api.messages.batches.results(job.provider_batch_id)) {
      if (r.custom_id !== "job" || r.result.type !== "succeeded") continue;
      const msg = r.result.message;
      model = msg.model;
      usage = {
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
      };
      const text = msg.content.find((b) => b.type === "text");
      const handler = handlers.get(job.task);
      let parsed: unknown;
      try {
        parsed = text && text.type === "text" ? JSON.parse(text.text) : undefined;
      } catch {
        parsed = undefined;
      }
      const valid = handler?.schema.safeParse(parsed);
      if (handler && valid?.success) {
        await handler.apply(job.payload, valid.data);
        status = "ok";
        error = null;
        applied++;
      } else {
        status = "invalid_output";
        error = "batch result failed validation";
      }
    }
    const settled = await guard.settle({ reservationId: job.reservation_id, status, model, attempts: 1, usage, latencyMs: 0, error, batch: true }).catch((err) => {
      console.error("[ai] batch settle failed", err);
      return null;
    });
    if (settled?.alerts.length) void notifyAlerts(settled.alerts, env().AI_ALERT_WEBHOOK_URL);
    await markJob(job, status === "ok" ? "done" : "failed", error);
  }
  return applied;
}
