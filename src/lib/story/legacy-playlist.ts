import type { LegacyFrame, LegacyLine } from "./legacy-format";

/**
 * The order an old AI story is read in: every shown line of every scene, a card when
 * a chapter closed, and the end. System lines (arrivals, departures) are kept
 * for the backlog, never shown on stage. Pure.
 */
export type PlayItem = { type: "line"; f: number; l: number } | { type: "chapter"; f: number } | { type: "end"; f: number };

export function buildPlaylist(frames: LegacyFrame[]): PlayItem[] {
  const items: PlayItem[] = [];
  frames.forEach((frame, f) => {
    frame.lines.forEach((line, l) => {
      if (line.kind !== "system") items.push({ type: "line", f, l });
    });
    if (frame.chapterEnd && !frame.ending) items.push({ type: "chapter", f });
  });
  items.push({ type: "end", f: Math.max(0, frames.length - 1) });
  return items;
}

/** First item of the next scene (Skip). */
export function nextSceneIndex(items: PlayItem[], i: number): number {
  const f = items[i]?.f ?? 0;
  const j = items.findIndex((it, k) => k > i && (it.f > f || it.type === "end"));
  return j < 0 ? items.length - 1 : j;
}

/** The line shown for an item: its own, or (for cards) the scene's last shown line. */
export function lineFor(items: PlayItem[], frames: LegacyFrame[], i: number): { frame: LegacyFrame; line: LegacyLine | undefined; lineIndex: number } | null {
  const it = items[i];
  if (!it) return null;
  const frame = frames[it.f];
  if (!frame) return null;
  if (it.type === "line") return { frame, line: frame.lines[it.l], lineIndex: it.l };
  for (let k = i - 1; k >= 0; k--) {
    const p = items[k];
    if (p.type === "line" && p.f === it.f) return { frame, line: frame.lines[p.l], lineIndex: p.l };
    if (p.f !== it.f) break;
  }
  return { frame, line: undefined, lineIndex: 0 };
}
