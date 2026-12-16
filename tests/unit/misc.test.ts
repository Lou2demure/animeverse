import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePrefs, encodePrefs } from "@/lib/config/ui-prefs";
import { isDemoMode, resetEnvCache, resolvedAIProvider, env } from "@/lib/config/env";
import { assertOwnedKey } from "@/lib/storage";

describe("ui prefs cookie", () => {
  it("round-trips and defaults safely", () => {
    expect(decodePrefs(encodePrefs({ theme: "light", reduceMotion: true }))).toEqual({ theme: "light", reduceMotion: true });
    expect(decodePrefs("evil<script>")).toEqual({ theme: "dark", reduceMotion: false });
    expect(decodePrefs(undefined)).toEqual({ theme: "dark", reduceMotion: false });
  });
});

describe("environment modes", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    resetEnvCache();
  });

  it("falls back to demo mode + mock AI without credentials", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.AI_PROVIDER;
    resetEnvCache();
    expect(isDemoMode()).toBe(true);
    expect(resolvedAIProvider()).toBe("mock");
    expect(env().AI_MODEL).toBe("claude-opus-5-5");
  });

  it("uses Supabase + Anthropic when configured", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
    process.env.ANTHROPIC_API_KEY = "sk-test";
    delete process.env.DEMO_MODE;
    resetEnvCache();
    expect(isDemoMode()).toBe(false);
    expect(resolvedAIProvider()).toBe("anthropic");
  });

  it("treats empty strings as unset", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "";
    resetEnvCache();
    expect(isDemoMode()).toBe(true);
  });
});

describe("storage keys", () => {
  const uid = "aaaaaaaa-0000-0000-0000-000000000001";
  it("accepts keys inside the user's folder", () => {
    expect(() => assertOwnedKey(uid, `${uid}/char1/front.png`)).not.toThrow();
  });
  it("rejects other users and traversal", () => {
    expect(() => assertOwnedKey(uid, `bbbbbbbb-0000-0000-0000-000000000002/x.png`)).toThrow();
    expect(() => assertOwnedKey(uid, `${uid}/../other/x.png`)).toThrow();
    expect(() => assertOwnedKey(uid, `${uid}`)).toThrow();
  });
});

describe("demo session secret", () => {
  it("never uses the known development secret in production", async () => {
    const { demoSessionSecret, resetEnvCache } = await import("@/lib/config/env");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DEMO_SESSION_SECRET", "");
    resetEnvCache();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const a = demoSessionSecret();
      expect(a).not.toBe("animeverse-insecure-dev-demo-secret");
      expect(a).toHaveLength(64);
      expect(demoSessionSecret()).toBe(a); // stable within the process
    } finally {
      warn.mockRestore();
      vi.unstubAllEnvs();
      resetEnvCache();
    }
  });
});
