"use server";

import Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth/session";
import { deleteCredential, looksLikeAnthropicKey, saveCredential } from "@/lib/ai/credentials";
import { availableAIProviders } from "@/lib/config/env";

export type OwnKeyState = { ok?: boolean; error?: string; hint?: string; note?: string } | undefined;

/**
 * Saves the player's own Anthropic key (encrypted on the server; the browser
 * only gets the hint back). The key is checked with a free Models API call
 * first, so a typo is caught now rather than on the next story turn.
 */
export async function saveOwnKeyAction(_prev: OwnKeyState, form: FormData): Promise<OwnKeyState> {
  const { user } = await requireSession();
  if (!availableAIProviders().byok) return { error: "Own API keys are turned off on this server." };
  const key = String(form.get("apiKey") ?? "").trim();
  if (!looksLikeAnthropicKey(key)) return { error: "That doesn't look like an Anthropic API key (it starts with sk-ant-)." };

  let note: string | undefined;
  try {
    await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      return { error: "Anthropic rejected that key. Check that you copied all of it and that it is active." };
    }
    // Network trouble isn't the key's fault: save it, and the first turn will tell.
    note = "Saved, but the key couldn't be checked right now.";
    console.warn("[settings] couldn't verify an own API key", err instanceof Error ? err.message : err);
  }
  try {
    const saved = await saveCredential(user.id, "anthropic", key);
    revalidatePath("/settings");
    return { ok: true, hint: saved.hint, note };
  } catch (err) {
    console.error("[settings] saving own key failed", err);
    return { error: "Couldn't save the key. Please try again." };
  }
}

export async function removeOwnKeyAction(): Promise<OwnKeyState> {
  const { user, repo } = await requireSession();
  try {
    await deleteCredential(user.id, "anthropic");
    const profile = await repo.getProfile();
    // Don't leave the player pointed at a key that no longer exists.
    if (profile.settings.storyteller === "byok") await repo.updateProfile({ settings: { storyteller: "default" } });
    revalidatePath("/settings");
    return { ok: true };
  } catch (err) {
    console.error("[settings] removing own key failed", err);
    return { error: "Couldn't remove the key. Please try again." };
  }
}
