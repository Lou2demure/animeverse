import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaTool } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { fillMissingNulls } from "../fill-nulls";
import { AIError, type LLMMessage, type LLMProvider, type ProviderResult, type StructuredRequest, type TaskModelConfig, type Usage } from "../types";

function toContent(content: LLMMessage["content"]): string | BetaContentBlockParam[] {
  if (typeof content === "string") return content;
  return content.map((part) =>
    part.type === "text"
      ? // A cache marker ends a stable prefix (the story's world and cast), so
        // later turns of the same story read it at a tenth of the price or less.
        { type: "text" as const, text: part.text, ...(part.cache ? { cache_control: { type: "ephemeral" as const } } : {}) }
      : { type: "image" as const, source: { type: "base64" as const, media_type: part.mediaType, data: part.base64 } },
  );
}

/**
 * Models that accept the server-side refusal fallback. Haiku 5.5 has none,
 * and older models predate it, so the parameter is left out for them.
 */
export function supportsServerFallback(model: string) {
  return /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5|fable-5-1|fable-5-2)$/.test(model);
}

function usageOf(response: BetaMessage): Usage {
  return {
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
    cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
  };
}

const RESULT_TOOL = "submit_result";
const TOOL_INSTRUCTION = `Deliver your whole answer by calling the ${RESULT_TOOL} tool exactly once, with the complete result as its input. Do not write the answer as plain text.`;

/** The result as a tool. Not strict, so no grammar is compiled: any schema size works. */
function resultTool(schema: z.ZodType): BetaTool {
  const inputSchema: Record<string, unknown> = { ...z.toJSONSchema(schema, { target: "draft-2020-12", io: "output" }) };
  delete inputSchema.$schema;
  return {
    name: RESULT_TOOL,
    description: "Submit the result. Its input must match this schema exactly.",
    input_schema: { ...inputSchema, type: "object" } as BetaTool["input_schema"],
  };
}

/**
 * Anthropic adapter. Uses structured outputs (output_config.format with a zod
 * schema; or, for schemas too large to compile, a single non-strict result
 * tool), adaptive thinking (the default on current models), per-task
 * effort, and server-side refusal fallbacks. The SDK retries transient
 * errors (429/5xx/connection) itself.
 */
export class AnthropicProvider implements LLMProvider {
  readonly id = "anthropic";
  readonly isMock = false;
  private readonly client: Anthropic;

  /** `id` is "anthropic" for the platform's key; a player's own key keeps the same id (same prices). */
  constructor(apiKey: string, opts: { baseURL?: string } = {}) {
    this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}) });
  }

  async generateStructured<T>(req: StructuredRequest<T> & { config: TaskModelConfig }): Promise<ProviderResult> {
    const messages: BetaMessageParam[] = req.messages.map((m) => ({ role: m.role, content: toContent(m.content) }));
    const base = {
      model: req.config.model,
      max_tokens: req.config.maxTokens,
      messages,
      ...(supportsServerFallback(req.config.model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    };
    let response: BetaMessage;
    let output: unknown;
    try {
      if (req.outputMode === "tool") {
        response = await this.client.beta.messages.create({
          ...base,
          // Stable system prompt (with the fixed tool instruction) is cached across turns of the same task.
          system: [{ type: "text", text: `${req.system}\n\n${TOOL_INSTRUCTION}`, cache_control: { type: "ephemeral" } }],
          tools: [resultTool(req.schema)],
          tool_choice: { type: "auto" },
          output_config: { effort: req.config.effort },
        });
        const call = response.content.find((b) => b.type === "tool_use" && b.name === RESULT_TOOL);
        output = call && call.type === "tool_use" ? fillMissingNulls(req.schema, call.input) : undefined;
      } else {
        const parsed = await this.client.beta.messages.parse({
          ...base,
          // Stable system prompt is cached across turns of the same task.
          system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
          output_config: { effort: req.config.effort, format: betaZodOutputFormat(req.schema) },
        });
        response = parsed;
        output = parsed.parsed_output;
      }
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        throw new AIError("The Claude API key was rejected. Check the key (or your own key in Settings).", "not_configured");
      }
      if (err instanceof Anthropic.RateLimitError) throw new AIError("AI provider rate limit reached", "rate_limited", true);
      if (err instanceof Anthropic.APIError) throw new AIError(`AI provider error (${err.status ?? "network"}): ${err.message}`, "provider_error", true);
      throw err;
    }

    // These replies were billed even though they're unusable: report their usage.
    const usage = usageOf(response);
    if (response.stop_reason === "refusal") {
      throw new AIError("The model declined to continue this content.", "refused", false, usage);
    }
    if (response.stop_reason === "max_tokens") {
      throw new AIError("The model ran out of output tokens.", "invalid_output", true, usage);
    }
    if (output === undefined) {
      throw new AIError(`The model replied without calling ${RESULT_TOOL}.`, "invalid_output", true, usage);
    }

    return { output, model: response.model, usage };
  }
}
