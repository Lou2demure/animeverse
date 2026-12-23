import { env } from "@/lib/config/env";
import type { AITask, Effort, TaskModelConfig } from "./types";

/**
 * Per-task defaults. The model comes from, in order:
 *   1. the request's own override,
 *   2. the admin's model routing (ai_settings.model_routing, from the dashboard),
 *   3. AI_MODEL_<TASK> (e.g. AI_MODEL_ANALYZE_REFERENCE_IMAGE=claude-haiku-5-5),
 *   4. AI_MODEL.
 * maxTokens includes thinking; the admin's max_output_tokens caps it.
 */
const DEFAULTS: Record<AITask, { effort: Effort; maxTokens: number }> = {
  analyze_reference_image: { effort: "medium", maxTokens: 4096 },
};

export function taskConfig(
  task: AITask,
  override?: Partial<TaskModelConfig>,
  opts: { routing?: Record<string, string>; maxOutputTokens?: number } = {},
): TaskModelConfig {
  const e = env();
  const { effort, maxTokens } = DEFAULTS[task];
  const defaults = { effort, maxTokens };
  const perTaskModel = process.env[`AI_MODEL_${task.toUpperCase()}`];
  const model = override?.model || opts.routing?.[task] || perTaskModel || e.AI_MODEL;
  const config = { ...defaults, ...override, model };
  if (opts.maxOutputTokens) config.maxTokens = Math.min(config.maxTokens, opts.maxOutputTokens);
  return config;
}
