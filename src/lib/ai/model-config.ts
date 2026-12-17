import { env } from "@/lib/config/env";
import type { AITask, Effort, TaskModelConfig } from "./types";

/**
 * Per-task defaults. The model comes from, in order:
 *   1. the request's own override,
 *   2. the admin's model routing (ai_settings.model_routing, from the dashboard),
 *   3. AI_MODEL_<TASK> (e.g. AI_MODEL_NARRATE_TURN=claude-sonnet-5-5),
 *   4. AI_BACKGROUND_MODEL for background bookkeeping tasks (the player
 *      never reads their output directly; default claude-haiku-5-5),
 *   5. AI_MODEL.
 * Effort follows the work: narrative writing gets more thought, bookkeeping
 * tasks less. maxTokens includes thinking; the admin's max_output_tokens caps it.
 */
const DEFAULTS: Record<AITask, { effort: Effort; maxTokens: number; background?: true }> = {
  ping: { effort: "low", maxTokens: 1024, background: true },
  interpret_player_input: { effort: "low", maxTokens: 4096, background: true },
  narrate_turn: { effort: "high", maxTokens: 16000 },
  character_dialogue: { effort: "medium", maxTokens: 8000 },
  generate_choices: { effort: "low", maxTokens: 4096 },
  character_behavior: { effort: "medium", maxTokens: 8000 },
  retrieve_memory_queries: { effort: "low", maxTokens: 2048, background: true },
  extract_memories: { effort: "medium", maxTokens: 8000, background: true },
  summarize_story: { effort: "medium", maxTokens: 8000, background: true },
  consolidate_memories: { effort: "low", maxTokens: 4096, background: true },
  update_relationships: { effort: "medium", maxTokens: 4096 },
  update_story_state: { effort: "medium", maxTokens: 8000 },
  plan_visuals: { effort: "low", maxTokens: 4096, background: true },
  analyze_reference_image: { effort: "medium", maxTokens: 4096 },
};

export function isBackgroundTask(task: AITask) {
  return Boolean(DEFAULTS[task].background);
}

export function taskConfig(
  task: AITask,
  override?: Partial<TaskModelConfig>,
  opts: { routing?: Record<string, string>; maxOutputTokens?: number } = {},
): TaskModelConfig {
  const e = env();
  const { effort, maxTokens } = DEFAULTS[task];
  const defaults = { effort, maxTokens };
  const perTaskModel = process.env[`AI_MODEL_${task.toUpperCase()}`];
  const model =
    override?.model ||
    opts.routing?.[task] ||
    perTaskModel ||
    (isBackgroundTask(task) ? e.AI_BACKGROUND_MODEL : undefined) ||
    e.AI_MODEL;
  const config = { ...defaults, ...override, model };
  if (opts.maxOutputTokens) config.maxTokens = Math.min(config.maxTokens, opts.maxOutputTokens);
  return config;
}
