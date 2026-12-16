import { z } from "zod";
import { registerMockResponder } from "@/lib/ai/providers/mock";
import { keywordsOf } from "./memory";
import type { MemoryConsolidation, StoryMemory, StoryState } from "./types";

/**
 * Memory consolidation. Over a long story a character piles up small,
 * everyday memories. Once enough old minor ones build up for one character,
 * they're merged into a single summary memory. The originals stay in storage
 * (inactive), so nothing is lost, and branching from before the merge
 * brings them back.
 *
 * Only plain first-hand memories are merged: promises, secrets, revelations,
 * rumours and anything important stay as they are.
 */
export const CONSOLIDATION = {
  /** A memory must be at least this many turns old. */
  minAge: 12,
  /** Merge once a character has this many eligible memories... */
  minCount: 8,
  /** ...taking at most this many, oldest first. */
  batch: 12,
  maxImportance: 3,
} as const;

const KEEP_TYPES = new Set(["promise", "secret", "revelation"]);

export function pickConsolidation(memories: StoryMemory[], turn: number): { characterId: string; memories: StoryMemory[] } | null {
  const byChar = new Map<string, StoryMemory[]>();
  for (const m of memories) {
    if (!m.characterId || m.supersededAtTurn !== undefined) continue;
    if (m.importance > CONSOLIDATION.maxImportance || m.epistemic !== "witnessed" || KEEP_TYPES.has(m.type)) continue;
    if (turn - m.turn < CONSOLIDATION.minAge) continue;
    byChar.set(m.characterId, [...(byChar.get(m.characterId) ?? []), m]);
  }
  const best = [...byChar.entries()].sort((a, b) => b[1].length - a[1].length)[0];
  if (!best || best[1].length < CONSOLIDATION.minCount) return null;
  const picked = [...best[1]].sort((a, b) => a.turn - b.turn).slice(0, CONSOLIDATION.batch);
  return { characterId: best[0], memories: picked };
}

export const consolidationSchema = z.object({
  summary: z.string().describe("One short paragraph, in the character's point of view (third person), of what these memories add up to."),
  keywords: z.array(z.string()).describe("Up to 8 lowercase words someone might mention that should bring this back."),
});

export const CONSOLIDATE_SYSTEM = `You maintain a character's long-term memory in an interactive visual novel.
You get a list of a character's older, minor memories. Merge them into ONE short summary (at most 80 words) that keeps:
- concrete facts (names, places, what was said or done) that could matter later,
- how the character felt overall, and how that changed.
Do not invent anything that isn't in the memories. Write in third person about the character ("Hikari remembers…").`;

export function consolidationPrompt(name: string, memories: StoryMemory[]) {
  return `Character: ${name}\nMemories (oldest first):\n${memories.map((m) => `- (turn ${m.turn}, ${m.type}) ${m.content}`).join("\n")}`;
}

/** Used when the AI call fails: a plain digest, still accurate. */
export function fallbackSummary(name: string, memories: StoryMemory[]) {
  const turns = `${memories[0].turn}–${memories.at(-1)!.turn}`;
  return `${name} remembers, from turns ${turns}: ${memories.map((m) => m.content.replace(/[.\s]+$/, "")).join("; ")}.`.slice(0, 900);
}

export function toConsolidation(
  pick: { characterId: string; memories: StoryMemory[] },
  summary: string,
  keywords: string[],
): MemoryConsolidation {
  const ms = pick.memories;
  return {
    characterId: pick.characterId,
    memoryIds: ms.map((m) => m.id),
    content: summary.trim().slice(0, 900),
    keywords: [...new Set([...keywords.map((k) => k.toLowerCase().trim()).filter(Boolean), ...ms.flatMap((m) => m.keywords)])].slice(0, 12),
    importance: Math.min(5, Math.max(...ms.map((m) => m.importance)) + 1),
    aboutProtagonist: ms.some((m) => m.aboutProtagonist),
  };
}

/** Checks a consolidation against the current state; returns null if anything is off. */
export function validConsolidation(c: MemoryConsolidation | null, state: Pick<StoryState, "memories">): MemoryConsolidation | null {
  if (!c || !c.content.trim() || c.memoryIds.length < 2) return null;
  const byId = new Map(state.memories.map((m) => [m.id, m]));
  const ok = c.memoryIds.every((id) => {
    const m = byId.get(id);
    return m && m.characterId === c.characterId && m.supersededAtTurn === undefined;
  });
  return ok ? c : null;
}

registerMockResponder("consolidate_memories", (req) => {
  const text = typeof req.messages[0]?.content === "string" ? req.messages[0].content : "";
  const name = /^Character: (.+)$/m.exec(text)?.[1] ?? "They";
  const lines = text.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.replace(/^- \(turn \d+, \w+\) /, ""));
  return {
    summary: `[Demo] ${name} remembers ${lines.length} small moments: ${lines.slice(0, 3).join("; ")}${lines.length > 3 ? "; and more" : ""}.`,
    keywords: keywordsOf(lines.join(" ")).slice(0, 8),
  };
});
