import { env } from "@/lib/config/env";
import type { AITask, Effort, TaskModelConfig } from "./types";

/**
 * Per-task defaults. The model comes from AI_MODEL unless overridden with
 * AI_MODEL_<TASK> (e.g. AI_MODEL_EXTRACT_MEMORIES=claude-haiku-5-5).
 * Effort follows the work: narrative writing gets more thought, bookkeeping
 * tasks less.
 */
const DEFAULTS: Record<AITask, { effort: Effort; maxTokens: number }> = {
  ping: { effort: "low", maxTokens: 1024 },
  interpret_player_input: { effort: "low", maxTokens: 4096 },
  narrate_turn: { effort: "high", maxTokens: 16000 },
  character_dialogue: { effort: "medium", maxTokens: 8000 },
  generate_choices: { effort: "low", maxTokens: 4096 },
  character_behavior: { effort: "medium", maxTokens: 8000 },
  retrieve_memory_queries: { effort: "low", maxTokens: 2048 },
  extract_memories: { effort: "medium", maxTokens: 8000 },
  summarize_story: { effort: "medium", maxTokens: 8000 },
  consolidate_memories: { effort: "low", maxTokens: 4096 },
  update_relationships: { effort: "medium", maxTokens: 4096 },
  update_story_state: { effort: "medium", maxTokens: 8000 },
  plan_visuals: { effort: "low", maxTokens: 4096 },
  analyze_reference_image: { effort: "medium", maxTokens: 4096 },
};

export function taskConfig(task: AITask, override?: Partial<TaskModelConfig>): TaskModelConfig {
  const e = env();
  const perTaskModel = process.env[`AI_MODEL_${task.toUpperCase()}`];
  return {
    model: perTaskModel || e.AI_MODEL,
    ...DEFAULTS[task],
    ...override,
  };
}
