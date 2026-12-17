import { z } from "zod";
import { fillMissingNulls } from "../fill-nulls";
import { AIError, type LLMMessage, type LLMProvider, type ProviderResult, type StructuredRequest, type TaskModelConfig } from "../types";

export type LocalProviderOptions = {
  /** Base URL of the Ollama server, e.g. http://localhost:11434. */
  baseUrl: string;
  model: string;
  contextTokens: number;
  apiKey?: string;
  /** For tests. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

type OllamaMessage = { role: "system" | "user" | "assistant"; content: string; images?: string[] };

type OllamaChatResponse = {
  model?: string;
  message?: { content?: string };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
};

function toOllama(m: LLMMessage): OllamaMessage {
  if (typeof m.content === "string") return { role: m.role, content: m.content };
  const text = m.content.filter((p) => p.type === "text").map((p) => p.text).join("\n\n");
  const images = m.content.flatMap((p) => (p.type === "image" ? [p.base64] : []));
  return images.length ? { role: m.role, content: text, images } : { role: m.role, content: text };
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const out: Record<string, unknown> = { ...z.toJSONSchema(schema, { target: "draft-2020-12", io: "output" }) };
  delete out.$schema;
  return out;
}

/** Pulls the first JSON object out of a reply, tolerating code fences or a stray sentence. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    return undefined;
  }
}

/**
 * Free storyteller: a model running on the player's own computer through
 * Ollama (https://ollama.com), using its native /api/chat endpoint.
 *
 * - Small schemas use Ollama's structured outputs (format = JSON schema), so
 *   the model can only produce matching JSON.
 * - Large schemas ("tool" output mode, e.g. a whole story turn) use plain JSON
 *   mode with the schema in the system prompt: constraining decoding with a
 *   schema that size is slow or fails on many local setups. The orchestrator
 *   validates every reply and retries once with the problems spelled out.
 *
 * Calls cost nothing, so the daily cost guard doesn't apply (isFree).
 */
export class LocalProvider implements LLMProvider {
  readonly id = "local";
  readonly isMock = false;
  readonly isFree = true;
  readonly fixedModel: string;
  private readonly opts: LocalProviderOptions;

  constructor(opts: LocalProviderOptions) {
    this.opts = opts;
    this.fixedModel = opts.model;
  }

  async generateStructured<T>(req: StructuredRequest<T> & { config: TaskModelConfig }): Promise<ProviderResult> {
    const schema = jsonSchemaOf(req.schema);
    const big = req.outputMode === "tool";
    const system = big
      ? `${req.system}\n\nReply with one JSON object only, no other text. It must match this JSON schema exactly (include every required field; use null where a nullable field has no value):\n${JSON.stringify(schema)}`
      : `${req.system}\n\nReply with one JSON object only, matching the requested schema.`;

    const body = {
      model: this.opts.model,
      stream: false,
      messages: [{ role: "system", content: system }, ...req.messages.map(toOllama)],
      format: big ? "json" : schema,
      // Thinking models (e.g. qwen3) otherwise spend the whole output budget
      // reasoning before the JSON, which is slow and runs out of tokens.
      think: false,
      options: { num_ctx: this.opts.contextTokens, num_predict: req.config.maxTokens },
      keep_alive: "30m",
    };

    const url = `${this.opts.baseUrl.replace(/\/+$/, "")}/api/chat`;
    const doFetch = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 300_000),
      });
    } catch (err) {
      const why = err instanceof Error && err.name === "TimeoutError" ? "it took too long to answer" : "it isn't reachable";
      throw new AIError(
        `The local storyteller at ${this.opts.baseUrl} didn't respond (${why}). Is Ollama running on this computer?`,
        "provider_error",
        true,
      );
    }

    const data = (await res.json().catch(() => null)) as OllamaChatResponse | null;
    if (!res.ok) {
      const detail = data?.error ?? `HTTP ${res.status}`;
      if (res.status === 404 && /not found/i.test(detail)) {
        throw new AIError(`The local model "${this.opts.model}" isn't installed. Run: ollama pull ${this.opts.model}`, "not_configured");
      }
      throw new AIError(`Local storyteller error: ${detail}`, "provider_error", res.status >= 500);
    }
    if (data?.done_reason === "length") {
      throw new AIError("The local model ran out of output tokens.", "invalid_output", true);
    }

    const content = data?.message?.content ?? "";
    const parsed = extractJson(content);
    if (parsed === undefined) {
      throw new AIError("The local model didn't reply with JSON.", "invalid_output", true);
    }

    return {
      output: fillMissingNulls(req.schema, parsed),
      model: data?.model ?? this.opts.model,
      usage: {
        inputTokens: data?.prompt_eval_count ?? 0,
        outputTokens: data?.eval_count ?? 0,
        cacheReadTokens: 0,
      },
    };
  }
}
