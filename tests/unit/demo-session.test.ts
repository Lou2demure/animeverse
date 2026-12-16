import { describe, expect, it } from "vitest";
import { signDemoSession, verifyDemoSession } from "@/lib/auth/demo-session";

const secret = "test-secret-123456789";
const payload = { uid: "11111111-2222-3333-4444-555555555555", name: "Rin", iat: Math.floor(Date.now() / 1000) };

describe("demo session cookie", () => {
  it("round-trips a signed payload", async () => {
    const token = await signDemoSession(payload, secret);
    expect(await verifyDemoSession(token, secret)).toEqual(payload);
  });

  it("rejects a wrong secret", async () => {
    const token = await signDemoSession(payload, secret);
    expect(await verifyDemoSession(token, "another-secret-xyz123")).toBeNull();
  });

  it("rejects a tampered body", async () => {
    const token = await signDemoSession(payload, secret);
    const [, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...payload, uid: "attacker-uid-000000" })).toString("base64url");
    expect(await verifyDemoSession(`${forged}.${sig}`, secret)).toBeNull();
  });

  it("rejects garbage and expired tokens", async () => {
    expect(await verifyDemoSession("nope", secret)).toBeNull();
    expect(await verifyDemoSession(undefined, secret)).toBeNull();
    const old = await signDemoSession({ ...payload, iat: 1000 }, secret);
    expect(await verifyDemoSession(old, secret)).toBeNull();
  });
});
