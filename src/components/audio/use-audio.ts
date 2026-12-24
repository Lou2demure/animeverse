"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { saveAudioSettingsAction } from "@/lib/audio/actions";
import { getAudioEngine, type AudioSnapshot } from "@/lib/audio/engine";
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from "@/lib/audio/schemas";

const SERVER_SNAPSHOT: AudioSnapshot = { settings: DEFAULT_AUDIO_SETTINGS, status: "locked", musicId: null, ambienceIds: [], failed: [], previewSrc: null, line: null };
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
/** Settings changed on this device but not yet saved (e.g. the page was reloaded within the save delay). */
export const PENDING_SETTINGS_KEY = "av_audio_settings_pending";

function rememberPending(s: AudioSettings | null) {
  try {
    if (s) localStorage.setItem(PENDING_SETTINGS_KEY, JSON.stringify(s));
    else localStorage.removeItem(PENDING_SETTINGS_KEY);
  } catch {
    // private mode: the change still applies on this page
  }
}

/** Unsaved settings left by an earlier page, if any (they win over the copy the server sent). */
export function takePendingSettings(): unknown {
  try {
    const raw = localStorage.getItem(PENDING_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Saves settings left unsaved by an earlier page, then forgets them. */
export async function savePendingSettings(s: AudioSettings) {
  const res = await saveAudioSettingsAction(s);
  if (res.ok) rememberPending(null);
}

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
    // A newer change may be waiting already: only the last save says "Saved".
    if (latest.current) return;
    if (res.ok) rememberPending(null);
    setSaveState(res.ok ? "saved" : "error");
  }, []);

  const update = useCallback(
    (patch: Partial<AudioSettings> | ((s: AudioSettings) => AudioSettings)) => {
      const engine = getAudioEngine();
      const cur = engine.getSettings();
      const next = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
      engine.setSettings(next);
      latest.current = engine.getSettings();
      rememberPending(latest.current);
      setSaveState("saving");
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
