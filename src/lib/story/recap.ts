import { IMPORTANCE, type RelationshipValues } from "./types";
import type { PlayView } from "./view";

/** One word for how a character feels, from their relationship values. */
export function feeling(r: RelationshipValues): string {
  if (r.hostility >= 50) return "Hostile";
  if (r.romance >= 50) return "Smitten";
  const warmth = r.friendship + r.affection + r.trust - r.hostility - r.jealousy / 2;
  if (warmth >= 120) return "Close";
  if (warmth >= 50) return "Warm";
  if (warmth >= -20) return r.rivalry >= 40 ? "Competitive" : "Neutral";
  if (warmth >= -80) return "Wary";
  return "Cold";
}

export type Recap = {
  /** Chapters already closed, oldest first. */
  chapters: { index: number; title: string; summary: string }[];
  /** The storyteller's running summary of the story so far. */
  summary: string;
  /** The most important things that happened, oldest first. */
  keyEvents: { title: string; description: string; turn: number }[];
  /** Where each cast member stands with the protagonist. */
  bonds: { name: string; feeling: string; label: string }[];
  /** What the player did last, and the last thing said. */
  lastAction: string | null;
  lastLine: { speaker: string | null; text: string } | null;
  location: string | null;
};

const MAX_EVENTS = 4;

/**
 * A "Previously…" recap built from saved state only: no AI call, so it's
 * instant and costs nothing. Returns null when there's nothing to recap yet.
 */
export function buildRecap(view: PlayView): Recap | null {
  if (view.session.turn < 2) return null;
  const nameOf = new Map(view.cast.map((c) => [c.characterId, c.name]));
  const rank = (i: (typeof IMPORTANCE)[number]) => IMPORTANCE.indexOf(i);

  const keyEvents = [...view.events]
    .filter((e) => rank(e.importance) >= rank("moderate"))
    .sort((a, b) => rank(b.importance) - rank(a.importance) || b.turn - a.turn)
    .slice(0, MAX_EVENTS)
    .sort((a, b) => a.turn - b.turn)
    .map((e) => ({ title: e.title, description: e.description, turn: e.turn }));

  const lastTurn = view.messages.filter((m) => m.turn === view.session.turn);
  const lastPlayer = [...view.messages].reverse().find((m) => m.kind === "player");
  const lastSaid = [...lastTurn].reverse().find((m) => m.kind === "dialogue" || m.kind === "narration");

  return {
    chapters: view.chapters.filter((c) => c.status === "completed" && c.title).map(({ index, title, summary }) => ({ index, title, summary })),
    summary: view.session.runningSummary.trim(),
    keyEvents,
    bonds: view.relationships
      .filter((r) => nameOf.has(r.characterId))
      .map((r) => ({ name: nameOf.get(r.characterId)!, feeling: feeling(r), label: r.label })),
    lastAction: lastPlayer?.content ?? null,
    lastLine: lastSaid ? { speaker: lastSaid.kind === "dialogue" ? lastSaid.speakerName : null, text: lastSaid.content } : null,
    location: view.locations.find((l) => l.id === view.session.locationId)?.name ?? null,
  };
}
