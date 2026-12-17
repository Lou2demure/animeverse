import type { RecordedFrame, RecordedLine } from "./format";

/**
 * The order a replay is read in: every shown line of every scene, a card when
 * a chapter closed, and the end. System lines (arrivals, departures) are kept
 * for the backlog, as in the live player. Pure.
 */
export type PlayItem = { type: "line"; f: number; l: number } | { type: "chapter"; f: number } | { type: "end"; f: number };

export function buildPlaylist(frames: RecordedFrame[]): PlayItem[] {
  const items: PlayItem[] = [];
  frames.forEach((frame, f) => {
    frame.lines.forEach((line, l) => {
      if (line.kind !== "system") items.push({ type: "line", f, l });
    });
    if (frame.changes.chapterEnd && !frame.ending) items.push({ type: "chapter", f });
  });
  items.push({ type: "end", f: Math.max(0, frames.length - 1) });
  return items;
}

/** The item for a saved position (scene turn + line), or the nearest one before it. */
export function findPosition(items: PlayItem[], frames: RecordedFrame[], pos: { turn: number; line: number; finished?: boolean }): number {
  if (pos.finished) return items.length - 1;
  let best = 0;
  items.forEach((it, i) => {
    if (it.type === "end") return;
    const turn = frames[it.f]?.turn ?? 0;
    const line = it.type === "line" ? it.l : Number.MAX_SAFE_INTEGER;
    if (turn < pos.turn || (turn === pos.turn && line <= pos.line)) best = i;
  });
  return best;
}

/** First item of the next scene (Skip). */
export function nextSceneIndex(items: PlayItem[], i: number): number {
  const f = items[i]?.f ?? 0;
  const j = items.findIndex((it, k) => k > i && (it.f > f || it.type === "end"));
  return j < 0 ? items.length - 1 : j;
}

/** The line shown for an item: its own, or (for cards) the scene's last shown line. */
export function lineFor(items: PlayItem[], frames: RecordedFrame[], i: number): { frame: RecordedFrame; line: RecordedLine | undefined; lineIndex: number } | null {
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
