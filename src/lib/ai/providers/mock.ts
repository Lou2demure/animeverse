import { AIError, type AITask, type LLMProvider, type ProviderResult, type StructuredRequest, type TaskModelConfig } from "../types";

/**
 * DEMO MODE provider. Returns canned, deterministic content so the interface
 * can be exercised without API credentials. Everything it produces is shown
 * to the player with a "demo AI" label.
 *
 * Each task registers a responder that builds output from the request. The
 * orchestrator validates mock output with the same schema as real output, so
 * a broken responder fails loudly in tests.
 */
export type MockResponder = (req: StructuredRequest<unknown>) => unknown;

const responders = new Map<AITask, MockResponder>();

export function registerMockResponder(task: AITask, responder: MockResponder) {
  responders.set(task, responder);
}

registerMockResponder("ping", (req) => {
  const last = req.messages.at(-1);
  const text = typeof last?.content === "string" ? last.content : "";
  return {
    reply: `The narrator stirs. "I hear you${text ? `: ${text.slice(0, 80)}` : ""}. The demo storyteller is ready."`,
    mood: "curious",
  };
});

/** Stable small hash for deterministic variety. */
export function mockSeed(input: string) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) h = Math.imul(h ^ input.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class MockProvider implements LLMProvider {
  readonly id = "mock";
  readonly isMock = true;

  constructor(private readonly latencyMs = 250) {}

  async generateStructured<T>(req: StructuredRequest<T> & { config: TaskModelConfig }): Promise<ProviderResult> {
    const responder = responders.get(req.task);
    if (!responder) {
      throw new AIError(`No demo responder exists for task "${req.task}" yet.`, "not_configured");
    }
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    const output = responder(req as StructuredRequest<unknown>);
    const approxTokens = (s: string) => Math.ceil(s.length / 4);
    return {
      output,
      model: "mock-narrator",
      usage: {
        inputTokens: approxTokens(req.system + JSON.stringify(req.messages)),
        outputTokens: approxTokens(JSON.stringify(output)),
        cacheReadTokens: 0,
      },
    };
  }
}
