"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { encodePrefs, PREFS_COOKIE } from "@/lib/config/ui-prefs";
import { profileUpdateSchema } from "@/lib/data/types";

export type SettingsState = { ok?: boolean; error?: string; savedAt?: number } | undefined;

const formSchema = z.object({
  displayName: z.string(),
  theme: z.enum(["dark", "light", "system"]),
  textSpeed: z.coerce.number(),
  autoAdvanceDelayMs: z.coerce.number(),
  dialogueFontScale: z.coerce.number(),
  reduceMotion: z.literal("on").optional(),
  showRelationshipHud: z.literal("on").optional(),
  storyteller: z.enum(["default", "claude", "byok", "local"]).optional(),
});

export async function saveSettingsAction(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  const { repo } = await requireSession();
  const raw = formSchema.safeParse(Object.fromEntries(form));
  if (!raw.success) return { error: "Some settings were invalid." };

  const update = profileUpdateSchema.safeParse({
    displayName: raw.data.displayName,
    settings: {
      theme: raw.data.theme,
      textSpeed: raw.data.textSpeed,
      autoAdvanceDelayMs: raw.data.autoAdvanceDelayMs,
      dialogueFontScale: raw.data.dialogueFontScale,
      reduceMotion: raw.data.reduceMotion === "on",
      showRelationshipHud: raw.data.showRelationshipHud === "on",
      ...(raw.data.storyteller ? { storyteller: raw.data.storyteller } : {}),
    },
  });
  if (!update.success) return { error: update.error.issues[0]?.message ?? "Invalid settings." };

  try {
    const profile = await repo.updateProfile(update.data);
    (await cookies()).set(
      PREFS_COOKIE,
      encodePrefs({ theme: profile.settings.theme, reduceMotion: profile.settings.reduceMotion }),
      { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 },
    );
  } catch (err) {
    console.error("[settings] save failed", err);
    return { error: "Couldn't save your settings. Please try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true, savedAt: Date.now() };
}
