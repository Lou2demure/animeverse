import { afterEach, describe, expect, it } from "vitest";
import { decodePrefs, encodePrefs } from "@/lib/config/ui-prefs";
import { isDemoMode, resetEnvCache, resolvedAIProvider, env } from "@/lib/config/env";
import { MockImageProvider } from "@/lib/images/providers/mock";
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

describe("mock image provider", () => {
  it("is deterministic and marked as demo art", async () => {
    const p = new MockImageProvider();
    const a = await p.generate({ kind: "background", prompt: "rooftop at dusk", width: 640, height: 360 });
    const b = await p.generate({ kind: "background", prompt: "rooftop at dusk", width: 640, height: 360 });
    const svg = new TextDecoder().decode(a.bytes);
    expect(a.mimeType).toBe("image/svg+xml");
    expect(svg).toContain("demo art");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  });

  it("escapes prompt text", async () => {
    const out = await new MockImageProvider().generate({ kind: "cinematic", prompt: '<script>"x"</script>', width: 10, height: 10 });
    expect(new TextDecoder().decode(out.bytes)).not.toContain("<script>");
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
