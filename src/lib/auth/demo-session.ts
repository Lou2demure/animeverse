/**
 * Demo-mode session cookie. Used only when Supabase is not configured.
 * The cookie holds a signed payload (HMAC-SHA256 via Web Crypto, so it works
 * in both the Node runtime and the proxy).
 */
export const DEMO_COOKIE = "av_demo_session";
export const DEMO_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export type DemoSessionPayload = {
  uid: string;
  name: string;
  iat: number;
};

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function signDemoSession(payload: DemoSessionPayload, secret: string) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = b64url(await hmac(secret, body));
  return `${body}.${sig}`;
}

export async function verifyDemoSession(
  token: string | undefined | null,
  secret: string,
): Promise<DemoSessionPayload | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const expected = await hmac(secret, body);
    if (!timingSafeEqual(expected, fromB64url(sig))) return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (
      typeof parsed?.uid !== "string" ||
      typeof parsed?.name !== "string" ||
      typeof parsed?.iat !== "number"
    ) {
      return null;
    }
    if (Date.now() / 1000 - parsed.iat > DEMO_COOKIE_MAX_AGE) return null;
    return parsed as DemoSessionPayload;
  } catch {
    return null;
  }
}
