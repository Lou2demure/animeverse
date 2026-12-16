import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaContentBlockParam, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { AIError, type LLMMessage, type LLMProvider, type ProviderResult, type StructuredRequest, type TaskModelConfig } from "../types";

function toContent(content: LLMMessage["content"]): string | BetaContentBlockParam[] {
  if (typeof content === "string") return content;
  return content.map((part) =>
    part.type === "text"
      ? { type: "text" as const, text: part.text }
      : { type: "image" as const, source: { type: "base64" as const, media_type: part.mediaType, data: part.base64 } },
  );
}

/**
 * Anthropic adapter. Uses structured outputs (output_config.format with a zod
 * schema), adaptive thinking (the default on current models), per-task
 * effort, and server-side refusal fallbacks. The SDK retries transient
 * errors (429/5xx/connection) itself.
 */
export class AnthropicProvider implements LLMProvider {
  readonly id = "anthropic";
  readonly isMock = false;
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });
  }

  async generateStructured<T>(req: StructuredRequest<T> & { config: TaskModelConfig }): Promise<ProviderResult> {
    const messages: BetaMessageParam[] = req.messages.map((m) => ({ role: m.role, content: toContent(m.content) }));
    let response;
    try {
      response = await this.client.beta.messages.parse({
        model: req.config.model,
        max_tokens: req.config.maxTokens,
        // Stable system prompt is cached across turns of the same task.
        system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
        messages,
        output_config: { effort: req.config.effort, format: betaZodOutputFormat(req.schema) },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new AIError("AI provider rate limit reached", "rate_limited", true);
      if (err instanceof Anthropic.APIError) throw new AIError(`AI provider error (${err.status ?? "network"}): ${err.message}`, "provider_error", true);
      throw err;
    }

    if (response.stop_reason === "refusal") {
      throw new AIError("The model declined to continue this content.", "refused");
    }
    if (response.stop_reason === "max_tokens") {
      throw new AIError("The model ran out of output tokens.", "invalid_output", true);
    }

    return {
      output: response.parsed_output,
      model: response.model,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      },
    };
  }
}
