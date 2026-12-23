import type { z } from "zod";

/**
 * What AI is used for. Only one thing is left: describing an uploaded
 * character image, when the user presses "Describe with AI". Stories are
 * written by hand and played as written; nothing about them uses AI
 * (tests/unit/no-ai.test.ts keeps it that way).
 *
 * Every call is tagged with its task, so each can have its own model, effort,
 * schema, mock responder and usage numbers.
 */
export const AI_TASKS = ["analyze_reference_image"] as const;
export type AITask = (typeof AI_TASKS)[number];

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export type ImagePart = { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string };
/**
 * `cache: true` marks the end of a stable prefix (e.g. fixed
 * instructions). Providers with prompt caching
 * cache everything up to and including it; others ignore it.
 */
export type TextPart = { type: "text"; text: string; cache?: boolean };
export type LLMMessage = { role: "user" | "assistant"; content: string | Array<TextPart | ImagePart> };

export type TaskModelConfig = {
  model: string;
  effort: Effort;
  maxTokens: number;
};

export type StructuredRequest<T> = {
  task: AITask;
  /** Stable instructions first (cache-friendly); volatile context goes in messages. */
  system: string;
  messages: LLMMessage[];
  schema: z.ZodType<T>;
  /** Overrides the task's default config. */
  config?: Partial<TaskModelConfig>;
  /**
   * How the provider asks for the structured result.
   * - "constrained" (default): the API's structured outputs; the model can
   *   only produce JSON that matches the schema.
   * - "tool": the model returns the result as the input of a single tool
   *   call. Use it for schemas too large for constrained decoding (the API
   *   rejects them with "compiled grammar is too large"). The schema is then
   *   guidance only; the orchestrator still validates every reply.
   */
  outputMode?: "constrained" | "tool";
};

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Tokens written to the prompt cache (billed at a premium, read cheaply later). */
  cacheWriteTokens?: number;
};

export type ProviderResult = {
  /** Raw parsed JSON, validated again by the orchestrator. */
  output: unknown;
  usage: Usage;
  model: string;
};

export interface LLMProvider {
  readonly id: string;
  /** Mock providers are labelled in the UI as demo content. */
  readonly isMock: boolean;
  /** Calls cost nothing (e.g. a model on the player's computer): the daily cost guard is skipped. */
  readonly isFree?: boolean;
  /** One model for every task (local models), instead of AI_MODEL / AI_MODEL_<TASK>. */
  readonly fixedModel?: string;
  generateStructured<T>(
    req: StructuredRequest<T> & { config: TaskModelConfig },
  ): Promise<ProviderResult>;
}

export class AIError extends Error {
  constructor(
    message: string,
    readonly code: "invalid_output" | "refused" | "rate_limited" | "provider_error" | "not_configured",
    readonly retryable = false,
    /** Tokens the failed call still used (and was billed for), when known. */
    readonly usage?: Usage,
  ) {
    super(message);
    this.name = "AIError";
  }
}
