import { randomBytes } from "node:crypto";
import { z } from "zod";

/**
 * Server-side environment. Never import this from client components: it may
 * contain secrets. Public values are exposed separately in `publicEnv`.
 *
 * Every integration is optional. When a credential is missing the app falls
 * back to a clearly labelled demo implementation instead of crashing.
 */
const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),

  /**
   * "anthropic" | "local" | "mock". The default storyteller for players who
   * haven't picked one. Defaults to anthropic when a key exists, else local
   * when LOCAL_AI_MODEL is set, else mock.
   */
  AI_PROVIDER: z.enum(["anthropic", "local", "mock"]).optional(),
  /**
   * The platform's Anthropic key (server-only; never sent to the browser).
   * Use a dedicated key from its own Console workspace per environment, and
   * set a workspace spend limit there as a final backstop. Per-environment
   * keys win when set: ANTHROPIC_API_KEY_PRODUCTION on the live site,
   * ANTHROPIC_API_KEY_PREVIEW on preview deployments and
   * ANTHROPIC_API_KEY_DEVELOPMENT locally (see appEnvironment()).
   */
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_API_KEY_PRODUCTION: z.string().min(1).optional(),
  ANTHROPIC_API_KEY_PREVIEW: z.string().min(1).optional(),
  ANTHROPIC_API_KEY_DEVELOPMENT: z.string().min(1).optional(),
  /** "production" | "preview" | "development". Defaults to VERCEL_ENV, else NODE_ENV. */
  APP_ENV: z.enum(["production", "preview", "development"]).optional(),
  /** Default model for every AI task; per-task overrides via AI_MODEL_<TASK>. */
  AI_MODEL: z.string().min(1).default("claude-opus-5-5"),
  /** Cheaper model for background bookkeeping (memory upkeep, summaries). */
  AI_BACKGROUND_MODEL: z.string().min(1).default("claude-haiku-5-5"),
  /** Slack or Discord incoming-webhook URL for spending alerts. */
  AI_ALERT_WEBHOOK_URL: z.url().optional(),
  /**
   * Encrypts players' own API keys before they're stored (AES-256-GCM).
   * At least 32 characters; generate with `openssl rand -base64 48`.
   * Without it, "use my own API key" is turned off.
   */
  AI_KEY_ENCRYPTION_SECRET: z.string().min(32).optional(),
  AI_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
  /** Most AI calls one user may make in 24 hours (cost guard). */
  AI_DAILY_LIMIT_PER_USER: z.coerce.number().int().positive().default(400),

  /**
   * Free local storyteller (Ollama, or anything that speaks Ollama's /api/chat).
   * Setting LOCAL_AI_MODEL turns it on. The game's server calls this URL, so
   * it must be reachable from wherever the Next.js server runs.
   */
  LOCAL_AI_URL: z.url().default("http://localhost:11434"),
  LOCAL_AI_MODEL: z.string().min(1).optional(),
  /** Context window asked of the local model, in tokens. Story turns need a large one. */
  LOCAL_AI_CONTEXT_TOKENS: z.coerce.number().int().min(2048).default(16384),
  /** Optional bearer token, for a local model reached through a protected tunnel. */
  LOCAL_AI_API_KEY: z.string().min(1).optional(),
  /** How long to wait for one local-model reply, in ms. CPU-only computers can need well over 5 minutes. */
  LOCAL_AI_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(300_000),

  /** Which memory retriever picks the memories for each turn. Only "local" (free, built in) exists today. */
  MEMORY_RETRIEVER: z.enum(["local"]).default("local"),

  /** Force demo mode even when Supabase is configured. */
  DEMO_MODE: z.enum(["true", "false"]).optional(),
  /** Secret used to sign the demo-session cookie. */
  DEMO_SESSION_SECRET: z.string().min(16).optional(),
  /** Where the demo-mode file store keeps data. */
  DEMO_DATA_DIR: z.string().min(1).optional(),
});

export type ServerEnv = z.infer<typeof schema>;

let cached: ServerEnv | null = null;

export function env(): ServerEnv {
  if (cached) return cached;
  // Treat empty strings as unset so a blank line in .env doesn't break parsing.
  const raw = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration:\n${z.prettifyError(parsed.error)}`,
    );
  }
  cached = parsed.data;
  return cached;
}

/** For tests. */
export function resetEnvCache() {
  cached = null;
}

export function isSupabaseConfigured(e: ServerEnv = env()) {
  return Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/** Demo mode: no Supabase (or forced). Data lives in a local file store. */
export function isDemoMode(e: ServerEnv = env()) {
  return e.DEMO_MODE === "true" || !isSupabaseConfigured(e);
}

export type AIProviderId = "anthropic" | "local" | "mock";

export type AppEnvironment = "production" | "preview" | "development";

/** Which deployment this is: decides which Anthropic key the platform uses. */
export function appEnvironment(e: ServerEnv = env()): AppEnvironment {
  if (e.APP_ENV) return e.APP_ENV;
  const vercel = process.env.VERCEL_ENV;
  if (vercel === "production" || vercel === "preview" || vercel === "development") return vercel;
  return process.env.NODE_ENV === "production" ? "production" : "development";
}

/**
 * The platform's Anthropic key for this environment: the per-environment key
 * when set, else ANTHROPIC_API_KEY. Server-only.
 */
export function platformAnthropicKey(e: ServerEnv = env()): string | undefined {
  const perEnv = {
    production: e.ANTHROPIC_API_KEY_PRODUCTION,
    preview: e.ANTHROPIC_API_KEY_PREVIEW,
    development: e.ANTHROPIC_API_KEY_DEVELOPMENT,
  }[appEnvironment(e)];
  return perEnv ?? e.ANTHROPIC_API_KEY;
}

/** The server's default storyteller (players can pick another in Settings). */
export function resolvedAIProvider(e: ServerEnv = env()): AIProviderId {
  if (e.AI_PROVIDER) return e.AI_PROVIDER;
  if (platformAnthropicKey(e)) return "anthropic";
  if (e.LOCAL_AI_MODEL) return "local";
  return "mock";
}

/** Storytellers this server is set up for. The demo storyteller always works. */
export function availableAIProviders(e: ServerEnv = env()) {
  return {
    anthropic: Boolean(platformAnthropicKey(e)),
    local: Boolean(e.LOCAL_AI_MODEL),
    byok: Boolean(e.AI_KEY_ENCRYPTION_SECRET),
    mock: true,
  } as const;
}

/** Model name shown to users for a storyteller. */
export function aiModelLabel(provider: AIProviderId, e: ServerEnv = env()) {
  if (provider === "mock") return "mock-narrator";
  if (provider === "local") return e.LOCAL_AI_MODEL ?? "local model";
  return e.AI_MODEL;
}

// Shared through globalThis: the proxy and the app are separate bundles in one process.
const SECRET_KEY = Symbol.for("animeverse.demoSecret");
const holder = globalThis as typeof globalThis & { [SECRET_KEY]?: string };

export function demoSessionSecret(e: ServerEnv = env()) {
  if (e.DEMO_SESSION_SECRET) return e.DEMO_SESSION_SECRET;
  if (process.env.NODE_ENV === "production") {
    // Never sign sessions with a known value in production: anyone could forge
    // a cookie for any demo user. A random per-process secret is safe; sessions
    // just don't survive a restart (or span serverless instances) until
    // DEMO_SESSION_SECRET is set.
    if (!holder[SECRET_KEY]) {
      holder[SECRET_KEY] = randomBytes(32).toString("hex");
      console.warn("[animeverse] DEMO_SESSION_SECRET is not set; using a random per-process secret. Set it to keep demo sessions across restarts.");
    }
    return holder[SECRET_KEY]!;
  }
  return "animeverse-insecure-dev-demo-secret";
}

/** Summary safe to show to users (no secrets). */
export function runtimeModeSummary() {
  const e = env();
  return {
    demoMode: isDemoMode(e),
    auth: isDemoMode(e) ? "demo" : "supabase",
    aiProvider: resolvedAIProvider(e),
    aiModel: aiModelLabel(resolvedAIProvider(e), e),
    aiAvailable: availableAIProviders(e),
    appEnvironment: appEnvironment(e),
  } as const;
}
