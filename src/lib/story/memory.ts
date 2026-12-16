import type { StoryMemory } from "./types";

/**
 * Memory retrieval: which stored memories to put in front of the storyteller
 * this turn. Pure and deterministic so it can be unit-tested; the database
 * keeps every memory, this only picks the most relevant ones.
 *
 * Score = importance + recency + relevance to who is present and to what the
 * player just did. Critical memories (importance ≥ 9) are always included.
 */
export function keywordsOf(text: string): string[] {
  const STOP = new Set([
    "the", "and", "you", "your", "that", "this", "with", "for", "are", "was", "but", "not", "have", "she", "her", "his", "him",
    "they", "them", "what", "when", "where", "who", "why", "how", "from", "into", "about", "just", "will", "would", "could",
    "there", "their", "then", "than", "been", "were", "said", "says", "say", "tell", "told", "ask", "asked", "its", "it's",
  ]);
  return [...new Set(text.toLowerCase().match(/[a-zÀ-ɏ぀-ヿ一-鿿']{3,}/g) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);
}

/**
 * A light English stemmer so "promised", "promises" and "promise" match.
 * Not linguistics, just enough to stop near-misses; other scripts pass through.
 */
export function stem(word: string): string {
  const w = word.toLowerCase().replace(/'s$/, "");
  if (!/^[a-z]+$/.test(w) || w.length <= 4) return w;
  for (const [suffix, repl] of [
    ["ations", ""], ["ation", ""], ["ies", "y"], ["ied", "y"], ["ings", ""], ["ing", ""], ["edly", ""], ["ness", ""],
    ["ment", ""], ["ed", ""], ["ly", ""], ["es", ""], ["s", ""], ["e", ""],
  ] as const) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return stem2(w.slice(0, -suffix.length) + repl);
  }
  return w;
}
function stem2(w: string) {
  // "apologiz(e)" → "apologis"; doubled final consonants ("stopped" → "stop", but not "kiss")
  return w.replace(/iz$/, "is").replace(/([bdfgkmnprt])\1$/, "$1").replace(/e$/, "");
}

export function rankMemories(
  memories: StoryMemory[],
  ctx: { turn: number; presentIds: string[]; input: string },
  limits: { total?: number; perCharacter?: number } = {},
): StoryMemory[] {
  const total = limits.total ?? 14;
  const perCharacter = limits.perCharacter ?? 5;
  const words = new Set(keywordsOf(ctx.input).map(stem));
  const present = new Set(ctx.presentIds);

  const scored = memories.map((m) => {
    const age = Math.max(0, ctx.turn - m.turn);
    const recency = 4 / (1 + age / 4);
    const overlap = m.keywords.filter((k) => words.has(stem(k))).length + keywordsOf(m.content).filter((k) => words.has(stem(k))).length * 0.5;
    const relevance = (m.characterId && present.has(m.characterId) ? 3 : 0) + (m.characterId === null ? 1 : 0) + Math.min(overlap, 4) * 2;
    return { m, score: m.importance * 1.5 + recency + relevance };
  });
  scored.sort((a, b) => b.score - a.score || b.m.turn - a.m.turn);

  const out: StoryMemory[] = [];
  const perChar = new Map<string, number>();
  for (const { m } of scored) {
    const key = m.characterId ?? "story";
    const n = perChar.get(key) ?? 0;
    const critical = m.importance >= 9;
    if (!critical && (out.length >= total || n >= perCharacter)) continue;
    out.push(m);
    perChar.set(key, n + 1);
  }
  return out;
}

/** Cast members the text names (any part of their name, whole word, case-insensitive). */
export function mentionedIn(text: string, cast: { characterId: string; name: string }[]): string[] {
  const t = text.toLowerCase();
  if (!t) return [];
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return cast
    .filter((c) => c.name.toLowerCase().split(/\s+/).some((part) => part.length >= 2 && new RegExp(`(^|[^\\p{L}])${esc(part)}($|[^\\p{L}])`, "u").test(t)))
    .map((c) => c.characterId);
}
