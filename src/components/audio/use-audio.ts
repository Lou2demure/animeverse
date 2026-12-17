"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { saveAudioSettingsAction } from "@/lib/audio/actions";
import { getAudioEngine, type AudioSnapshot } from "@/lib/audio/engine";
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "@/lib/audio/schemas";

const SERVER_SNAPSHOT: AudioSnapshot = { settings: DEFAULT_AUDIO_SETTINGS, status: "locked", musicId: null, ambienceIds: [], failed: [], previewSrc: null };
const noop = () => () => undefined;

/** Live audio state (settings, unlock status, what's playing). */
export function useAudio(): AudioSnapshot {
  return useSyncExternalStore(
    typeof window === "undefined" ? noop : (fn) => getAudioEngine().subscribe(fn),
    () => getAudioEngine().getSnapshot(),
    () => SERVER_SNAPSHOT,
  );
}

const SAVE_DELAY_MS = 600;

/**
 * Changes audio settings: they apply at once (the engine), and are saved to
 * the profile shortly after the last change, so dragging a slider doesn't
 * send dozens of requests.
 */
export function useAudioSettingsWriter() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<AudioSettings | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const s = latest.current;
    latest.current = null;
    if (!s) return;
    setSaveState("saving");
    const res = await saveAudioSettingsAction(s);
    setSaveState(res.ok ? "saved" : "error");
  }, []);

  const update = useCallback(
    (patch: Partial<AudioSettings> | ((s: AudioSettings) => AudioSettings)) => {
      const engine = getAudioEngine();
      const cur = engine.getSettings();
      const next = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
      engine.setSettings(next);
      latest.current = engine.getSettings();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  // Save anything pending when the component goes away (e.g. closing the panel).
  useEffect(
    () => () => {
      if (latest.current) void flush();
    },
    [flush],
  );

  return { update, saveState };
}
