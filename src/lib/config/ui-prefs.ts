/**
 * Theme + motion preferences mirrored into a small cookie so the root layout
 * can render the right theme without a database round-trip. The database
 * (profiles.settings) stays the source of truth.
 */
export const PREFS_COOKIE = "av_prefs";

export type UiPrefs = { theme: "dark" | "light" | "system"; reduceMotion: boolean };

export function encodePrefs(p: UiPrefs) {
  return `${p.theme}.${p.reduceMotion ? 1 : 0}`;
}

export function decodePrefs(raw: string | undefined): UiPrefs {
  const [theme, motion] = (raw ?? "").split(".");
  return {
    theme: theme === "light" || theme === "system" ? theme : "dark",
    reduceMotion: motion === "1",
  };
}
