"use client";

import { useEffect } from "react";
import { getAudioEngine } from "@/lib/audio/engine";
import { UI_SOUND_EVENT_VALUES, audioSettingsSchema, type AudioSettings, type UiSoundEvent } from "@/lib/audio/schemas";
import { savePendingSettings, takePendingSettings } from "./use-audio";

/**
 * Mounted once per page area (app shell, play screen, replay screen):
 *   - applies the player's saved audio settings,
 *   - waits for the first click / tap / key press to allow sound,
 *   - plays interface sounds for clicks.
 *
 * Interface sounds: an element can say which sound it makes with
 * data-sfx="choice" (or confirm, open, close, save, load, navigate, click);
 * data-sfx="none" makes no sound. Otherwise links and tabs "navigate" and
 * buttons "click".
 */
export function AudioRoot({ settings }: { settings?: AudioSettings }) {
  // Re-apply only when the saved settings actually change (not on every re-render).
  const saved = settings ? JSON.stringify(settings) : null;
  useEffect(() => {
    const engine = getAudioEngine();
    // A change made just before the last page closed (still unsaved) wins, and is saved now.
    const pending = takePendingSettings();
    if (pending) {
      const s = audioSettingsSchema.parse(pending);
      engine.setSettings(s);
      void savePendingSettings(s);
    } else if (saved) engine.setSettings(JSON.parse(saved));
    engine.installUnlock();
  }, [saved]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target || typeof target.closest !== "function") return;
      const tagged = target.closest("[data-sfx]");
      const named = tagged?.getAttribute("data-sfx");
      if (named === "none") return;
      let event: UiSoundEvent | null = null;
      if (named && (UI_SOUND_EVENT_VALUES as string[]).includes(named)) event = named as UiSoundEvent;
      else {
        const el = target.closest("a[href], [role=tab], button, [role=button], summary");
        if (!el || (el as HTMLButtonElement).disabled) return;
        event = el.matches("a[href], [role=tab]") ? "navigate" : "click";
      }
      getAudioEngine().playUi(event);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}

/** Plays an interface sound from code (e.g. after a save succeeds). */
export function playUiSound(event: UiSoundEvent) {
  if (typeof window !== "undefined") getAudioEngine().playUi(event);
}
