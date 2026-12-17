import type { LLMMessage, Usage } from "../types";

/**
 * Model prices in USD per million tokens. The database table
 * ai_model_prices is the source of truth in live mode (admins can edit it);
 * this copy prices demo-mode calls and the worst-case estimate a call
 * reserves before it runs. Keep both in step with
 * https://platform.claude.com/docs/en/about-claude/pricing.
 */
export type ModelPrice = {
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache write (1.25x input). */
  cacheWrite: number;
  batchDiscount: number;
  longPromptThreshold?: number;
  longPromptMultiplier?: number;
};

export const DEFAULT_PRICES: ModelPrice[] = [
  { provider: "anthropic", model: "claude-fable-5-2", input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10, batchDiscount: 0.5 },
  { provider: "anthropic", model: "claude-opus-5-5", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, batchDiscount: 0.5 },
  { provider: "anthropic", model: "claude-opus-5", input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25, batchDiscount: 0.5 },
  { provider: "anthropic", model: "claude-opus-4-8", input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25, batchDiscount: 0.5 },
  { provider: "anthropic", model: "claude-sonnet-5-5", input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, batchDiscount: 0.5 },
  { provider: "anthropic", model: "claude-sonnet-5", input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5, batchDiscount: 0.5 },
  {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    cacheWrite: 0.125,
    batchDiscount: 0.5,
    longPromptThreshold: 100_000,
    longPromptMultiplier: 5,
  },
];

/** A provider's price for a model; unknown models get the provider's most expensive rates. */
export function priceFor(provider: string, model: string, prices: ModelPrice[] = DEFAULT_PRICES): ModelPrice | null {
  const exact = prices.find((p) => p.provider === provider && p.model === model);
  if (exact) return exact;
  const same = prices.filter((p) => p.provider === provider);
  if (!same.length) return null;
  return {
    provider,
    model,
    input: Math.max(...same.map((p) => p.input)),
    output: Math.max(...same.map((p) => p.output)),
    cacheRead: Math.max(...same.map((p) => p.cacheRead)),
    cacheWrite: Math.max(...same.map((p) => p.cacheWrite)),
    batchDiscount: Math.min(...same.map((p) => p.batchDiscount)),
  };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Actual cost of one call (mirrors public.ai_price_usage). */
export function costOf(price: ModelPrice | null, usage: Usage, batch = false): number {
  if (!price) return 0;
  const write = usage.cacheWriteTokens ?? 0;
  const prompt = usage.inputTokens + usage.cacheReadTokens + write;
  const mult = price.longPromptThreshold && prompt > price.longPromptThreshold ? (price.longPromptMultiplier ?? 1) : 1;
  let cost =
    ((usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + write * price.cacheWrite) *
      mult) /
    1e6;
  if (batch) cost *= 1 - price.batchDiscount;
  return round6(cost);
}

/** What caching saved on one call (mirrors public.ai_cache_savings). */
export function cacheSavingsOf(price: ModelPrice | null, usage: Usage): number {
  if (!price) return 0;
  const write = usage.cacheWriteTokens ?? 0;
  return round6((usage.cacheReadTokens * (price.input - price.cacheRead) - write * (price.cacheWrite - price.input)) / 1e6);
}

/** Tokens per image, generously (a large image is about 1,600 tokens). */
const IMAGE_TOKENS = 1800;

/**
 * Upper estimate of a request's input tokens. Current Claude tokenizers
 * average about 3.5 to 4 characters per token for English; 3 keeps the
 * estimate on the high side so a reservation rarely under-holds.
 */
export function estimateInputTokens(system: string, messages: LLMMessage[], extraChars = 0): number {
  let chars = system.length + extraChars;
  let images = 0;
  for (const m of messages) {
    if (typeof m.content === "string") chars += m.content.length;
    else
      for (const part of m.content) {
        if (part.type === "text") chars += part.text.length;
        else images++;
      }
  }
  return Math.ceil(chars / 3) + images * IMAGE_TOKENS + 50;
}

/**
 * Worst-case cost of one call: every input token uncached (or written to the
 * cache, the dearer of the two) and the full max_tokens of output (thinking
 * counts toward it).
 */
export function worstCaseCost(price: ModelPrice | null, inputTokens: number, maxOutputTokens: number): number {
  if (!price) return 0;
  const mult = price.longPromptThreshold && inputTokens > price.longPromptThreshold ? (price.longPromptMultiplier ?? 1) : 1;
  return round6(((inputTokens * Math.max(price.input, price.cacheWrite) + maxOutputTokens * price.output) * mult) / 1e6);
}
