import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { env, isDemoMode } from "@/lib/config/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Players' own provider API keys ("bring your own key").
 *
 * Keys are encrypted on the app server with AES-256-GCM before they are
 * stored, using AI_KEY_ENCRYPTION_SECRET (server-only) and the owner's id as
 * associated data, so a ciphertext copied to another account won't decrypt.
 * The browser only ever sees a short hint ("sk-ant-…a1B2").
 */
export type CredentialProvider = "anthropic";

const VERSION = "v1";

function keyFrom(secret: string) {
  return createHash("sha256").update(`animeverse.byok.${secret}`).digest();
}

export function encryptCredential(secret: string, ownerId: string, provider: CredentialProvider, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  cipher.setAAD(Buffer.from(`${ownerId}:${provider}`));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), body.toString("base64")].join(".");
}

export function decryptCredential(secret: string, ownerId: string, provider: CredentialProvider, stored: string): string {
  const [version, iv, tag, body] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !body) throw new Error("Unrecognised credential format");
  const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64"));
  decipher.setAAD(Buffer.from(`${ownerId}:${provider}`));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
}

export function keyHint(key: string) {
  return `${key.slice(0, 7)}…${key.slice(-4)}`;
}

/** Light format check; the real test is a free call to the provider (see verifyAnthropicKey). */
export function looksLikeAnthropicKey(key: string) {
  return /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key);
}

export type StoredCredential = { provider: CredentialProvider; hint: string; createdAt: string; lastUsedAt: string | null };

// Demo mode keeps keys in memory only (one server process, lost on restart).
const demoKeys = new Map<string, { ciphertext: string; hint: string; createdAt: string; lastUsedAt: string | null }>();

function secretOrThrow() {
  const secret = env().AI_KEY_ENCRYPTION_SECRET;
  if (!secret) throw new Error("Own API keys are turned off on this server (AI_KEY_ENCRYPTION_SECRET is not set).");
  return secret;
}

export async function saveCredential(ownerId: string, provider: CredentialProvider, key: string): Promise<StoredCredential> {
  const ciphertext = encryptCredential(secretOrThrow(), ownerId, provider, key);
  const hint = keyHint(key);
  const createdAt = new Date().toISOString();
  if (isDemoMode()) {
    demoKeys.set(`${ownerId}:${provider}`, { ciphertext, hint, createdAt, lastUsedAt: null });
  } else {
    const db = await createSupabaseServerClient();
    const { error } = await db
      .from("user_ai_credentials")
      .upsert({ owner_id: ownerId, provider, ciphertext, key_hint: hint, created_at: createdAt, last_used_at: null });
    if (error) throw new Error(error.message);
  }
  return { provider, hint, createdAt, lastUsedAt: null };
}

export async function deleteCredential(ownerId: string, provider: CredentialProvider) {
  if (isDemoMode()) {
    demoKeys.delete(`${ownerId}:${provider}`);
    return;
  }
  const db = await createSupabaseServerClient();
  const { error } = await db.from("user_ai_credentials").delete().eq("owner_id", ownerId).eq("provider", provider);
  if (error) throw new Error(error.message);
}

/** What Settings shows: the hint only, never the key. */
export async function listCredentials(ownerId: string): Promise<StoredCredential[]> {
  if (isDemoMode()) {
    return [...demoKeys.entries()]
      .filter(([k]) => k.startsWith(`${ownerId}:`))
      .map(([k, v]) => ({ provider: k.split(":")[1] as CredentialProvider, hint: v.hint, createdAt: v.createdAt, lastUsedAt: v.lastUsedAt }));
  }
  const db = await createSupabaseServerClient();
  const { data, error } = await db.from("user_ai_credentials").select("provider, key_hint, created_at, last_used_at").eq("owner_id", ownerId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ provider: r.provider as CredentialProvider, hint: r.key_hint, createdAt: r.created_at, lastUsedAt: r.last_used_at }));
}

/** The decrypted key, for a server-side call on the owner's behalf. */
export async function loadCredential(ownerId: string, provider: CredentialProvider): Promise<string | null> {
  const secret = env().AI_KEY_ENCRYPTION_SECRET;
  if (!secret) return null;
  if (isDemoMode()) {
    const row = demoKeys.get(`${ownerId}:${provider}`);
    if (!row) return null;
    row.lastUsedAt = new Date().toISOString();
    return decryptCredential(secret, ownerId, provider, row.ciphertext);
  }
  const db = await createSupabaseServerClient();
  const { data, error } = await db.from("user_ai_credentials").select("ciphertext").eq("owner_id", ownerId).eq("provider", provider).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  void db
    .from("user_ai_credentials")
    .update({ last_used_at: new Date().toISOString() })
    .eq("owner_id", ownerId)
    .eq("provider", provider)
    .then(({ error: e }) => e && console.warn("[ai] couldn't mark key used", e.message));
  return decryptCredential(secret, ownerId, provider, data.ciphertext);
}
