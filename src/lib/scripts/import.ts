import {
  countBlocks,
  MAX_BLOCK_TEXT,
  MAX_BLOCKS,
  MAX_SCENES,
  newBlock,
  newScene,
  type BlockType,
  type ScriptBlock,
  type ScriptContent,
  type ScriptScene,
} from "./format";

/**
 * Import Script: turns a pasted script into the same scenes and blocks the
 * editor makes by hand. Ordinary text rules only: no AI, no network. Pure
 * module, so the import window can show the result on every keystroke.
 *
 *   [Scene: School Classroom]
 *   [Character] Kobato: Good morning!
 *   [Scene Narration] The classroom is unusually quiet.
 *   [Player] Did something happen?
 *
 * It forgives small slips (letter case, spacing, a misspelt tag, bold marks,
 * a tag in the middle of a line) and says what it read. Text is never dropped
 * quietly: whatever can't become a block is listed as an error with its line.
 */
export const IMPORT_EXAMPLE = `[Scene: School Classroom]
[Character] Kobato: Good morning!
[Scene Narration] The classroom is unusually quiet.
[Player] Did something happen?

[Scene: School Rooftop]
[Character] Kei: I wanted to talk to you.`;

export type ImportFix = { label: string; line: string };
export type ImportIssue = {
  /** Line in the pasted text, from 1. */
  line: number;
  /** error: this text is left out. warning: imported, but probably not as meant. note: a slip that was put right. */
  kind: "error" | "warning" | "note";
  message: string;
  /** Ways to put the line right: what the button says, and what the line becomes. */
  fixes: ImportFix[];
};
export type ParsedBlock = { line: number; type: BlockType; /** As written, for dialogue. Null: no name was given. */ name: string | null; text: string };
export type ParsedScene = { line: number; /** Null: blocks before the first heading. */ name: string | null; blocks: ParsedBlock[] };
export type ParsedScript = {
  scenes: ParsedScene[];
  issues: ImportIssue[];
  counts: Record<BlockType, number> & { blocks: number; scenes: number };
};

/** How names are compared: without letter case, extra spaces or width variants. */
export const nameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------
const TAG_WORDS: Record<BlockType, string[]> = {
  dialogue: ["character", "character dialogue", "dialogue"],
  narration: ["scene narration", "narration", "narrator", "scene description"],
  player: ["player", "player dialogue"],
};
const TAG_NAME: Record<BlockType, string> = { dialogue: "[Character]", narration: "[Scene Narration]", player: "[Player]" };
const COLON = /[:：]/;
/** A tag at the start of a line, whatever list marks or bold marks are around it. */
const LINE_TAG = /^\s*(?:(?:[-•>]|\*(?!\*)|\d+[.)])\s*)?(?:\*\*|__)?\s*[[［【]\s*([^\]］】]{1,200}?)\s*[\]］】]\s*(?:\*\*|__)?\s*(.*)$/;
/** Correctly written tags in the middle of a line (line breaks lost while copying). */
const INNER_TAG = /(?!^)\[\s*(?:character|scene narration|player|scene\s*:[^\]]+)\s*\]/gi;

type Tag = { type: BlockType; /** What follows a colon inside the brackets: [Character: Kobato]. */ inside: string; misspelt?: boolean } | { type: "scene"; name: string; misspelt?: boolean };

export function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function readTag(inner: string): Tag | null {
  const at = inner.search(COLON);
  const word = nameKey(at < 0 ? inner : inner.slice(0, at)).replace(/[_-]+/g, " ");
  const arg = at < 0 ? "" : inner.slice(at + 1).trim();
  for (const type of ["dialogue", "narration", "player"] as const) if (TAG_WORDS[type].includes(word)) return { type, inside: arg };
  if (/^(new )?scene( \d+)?$/.test(word)) return { type: "scene", name: arg || (/\d/.test(word) ? inner.trim() : "") };
  // [Scene School Rooftop] or [Scene - School Rooftop]
  const loose = at < 0 ? /^\s*scene\s*[-–—]?\s+(.+)$/i.exec(inner) : null;
  const near = (words: string[]) => words.some((w) => editDistance(word, w) <= (w.length > 6 ? 2 : 1));
  for (const type of ["narration", "dialogue", "player"] as const) if (near(TAG_WORDS[type])) return { type, inside: arg, misspelt: true };
  if (loose) return { type: "scene", name: loose[1].trim(), misspelt: true };
  if (arg && near(["scene"])) return { type: "scene", name: arg, misspelt: true };
  return null;
}

const unbold = (s: string) => s.replace(/^\s*(?:\*\*|__)\s*/, "").replace(/\s*(?:\*\*|__)\s*$/, "").trim();

/** "Kobato: Hello" → name and text. Null when there is no name before a colon. */
function splitSpeaker(rest: string): { name: string; text: string } | null {
  const at = rest.search(COLON);
  if (at <= 0) return null;
  const name = unbold(rest.slice(0, at));
  if (!name || name.length > 80) return null;
  // "**Kobato:** Hello": the bold ends after the colon.
  const text = rest.slice(at + 1);
  return { name, text: (/^\s*(?:\*\*|__)/.test(rest) || /^(?:\*\*|__)/.test(text) ? text.replace(/^\s*(?:\*\*|__)/, "") : text).trim() };
}

/** Cuts text that is too long for one block where it reads best: between paragraphs, lines, sentences or words. */
export function splitLongText(text: string, max = MAX_BLOCK_TEXT): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const sentence = [...head.matchAll(/[.!?…。！？]["'”’»)]*(?=\s)/g)].at(-1);
    const at = [head.lastIndexOf("\n\n"), head.lastIndexOf("\n"), sentence ? sentence.index + sentence[0].length : -1, head.lastIndexOf(" ")].find((i) => i > max / 4) ?? max;
    out.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

// ---------------------------------------------------------------------------
// Reading the pasted text
// ---------------------------------------------------------------------------
export function parseImport(input: string, characterNames: string[] = []): ParsedScript {
  const known = new Map(characterNames.map((n) => [nameKey(n), n]));
  const scenes: ParsedScene[] = [];
  const issues: ImportIssue[] = [];
  const issue = (line: number, kind: ImportIssue["kind"], message: string, fixes: ImportFix[] = []) => issues.push({ line, kind, message, fixes });

  type Open = ParsedBlock & { lines: string[]; awaitsName: boolean; sameLine: boolean };
  let open: Open | null = null;
  /** Inside text that belongs to no block; it was reported at its first line. */
  let stray = false;
  let blanks = 0;
  /** Lines that hold more than one thing, so replacing the whole line would lose some of it. */
  const mixed = new Set<number>();

  const scene = (line: number) => {
    if (!scenes.length) scenes.push({ line, name: null, blocks: [] });
    return scenes[scenes.length - 1];
  };
  const close = () => {
    if (!open) return;
    const { line, type, name, lines, sameLine } = open;
    open = null;
    const text = lines.join("\n").trim();
    if (!text) {
      issue(line, "error", type === "dialogue" && name ? `${name} doesn’t say anything here, so this line is left out.` : `There is no text after ${TAG_NAME[type]}, so this line is left out.`);
      return;
    }
    if (type === "dialogue" && !name) {
      const who = [...known.values()].sort((a, b) => b.length - a.length).find((n) => nameKey(text).startsWith(`${nameKey(n)} `));
      const rest = who ? text.split("\n")[0].trim().slice(who.length).replace(/^[\s,–—-]+/, "") : "";
      issue(line, "warning", "Who says this? Write the name and a colon before the line, like “[Character] Kobato: Hello”. Until then its speaker is left empty.", who && rest && sameLine ? [{ label: `${who} says it`, line: `[Character] ${who}: ${rest}` }] : []);
    }
    const parts = splitLongText(text);
    if (parts.length > 1) issue(line, "note", `This is longer than one block can hold (${MAX_BLOCK_TEXT} characters), so it becomes ${parts.length} blocks in a row.`);
    for (const part of parts) scene(line).blocks.push({ line, type, name, text: part });
  };
  const start = (line: number, type: BlockType, name: string | null, text: string) => {
    close();
    stray = false;
    blanks = 0;
    open = { line, type, name, text: "", lines: text ? [text] : [], awaitsName: type === "dialogue" && !name && !text, sameLine: !!text };
  };
  /** Text without a tag of its own: it continues the block above. */
  const plain = (line: number, text: string, unknownTag?: string) => {
    if (open?.awaitsName) {
      const s = splitSpeaker(text);
      open.awaitsName = false;
      if (s) {
        open.name = s.name;
        open.lines = s.text ? [s.text] : [];
        blanks = 0;
        return;
      }
    }
    const said = splitSpeaker(text);
    const speaker = said && known.get(nameKey(said.name));
    const inTag = LINE_TAG.exec(text)?.[2].trim();
    const fixes: ImportFix[] = [];
    if (speaker) fixes.push({ label: `${speaker} says it`, line: `[Character] ${text.trim()}` });
    if (unknownTag && inTag && unknownTag.split(/\s+/).length <= 4) fixes.push({ label: `${unknownTag} says it`, line: `[Character] ${unknownTag}: ${inTag.replace(/^[:：]\s*/, "")}` });
    fixes.push({ label: "Make it narration", line: `[Scene Narration] ${text.trim()}` });

    if (open) {
      if (speaker) issue(line, "warning", `This looks like something ${speaker} says, but it has no [Character] tag. For now it is part of the block above.`, fixes);
      else if (unknownTag) issue(line, "warning", `“[${unknownTag}]” isn’t a tag Animeverse knows. For now this line is part of the block above.`, fixes);
      if (open.lines.length) for (; blanks > 0; blanks--) open.lines.push("");
      blanks = 0;
      open.lines.push(text.trimEnd());
      return;
    }
    if (stray && !speaker && !unknownTag) return;
    stray = true;
    issue(line, "error", unknownTag ? `“[${unknownTag}]” isn’t a tag Animeverse knows, so this text is left out.` : "This text has no tag in front of it, so it is left out.", fixes);
  };

  const read = (n: number, raw: string) => {
    if (!raw.trim()) {
      blanks++;
      return;
    }
    const m = LINE_TAG.exec(raw);
    if (!m) return plain(n, raw);
    const [, inner, rest] = m;
    const tag = readTag(inner);
    const who = known.get(nameKey(inner.replace(/[:：]\s*$/, "")));
    if (!tag || (tag.misspelt && who)) {
      if (!who) return plain(n, raw, inner);
      issue(n, "note", `Read “[${inner}]” as a line said by ${who}.`);
      return start(n, "dialogue", who, unbold(rest.replace(/^[:：]\s*/, "")));
    }
    if (tag.misspelt) issue(n, "note", `Read “[${inner}]” as ${tag.type === "scene" ? `the scene heading “${tag.name}”` : TAG_NAME[tag.type]}.`);
    if (tag.type === "scene") {
      close();
      stray = false;
      blanks = 0;
      const full = unbold(tag.name || rest.replace(/^[:：–—-]\s*/, ""));
      if (!full) issue(n, "warning", "This scene has no name. Write it like “[Scene: School Rooftop]”.");
      if (full.length > 80) issue(n, "note", "This scene name is longer than 80 characters, so its end is cut off.");
      scenes.push({ line: n, name: full.slice(0, 80).trim(), blocks: [] });
      if (tag.name && rest.trim()) {
        mixed.add(n);
        plain(n, rest);
      }
      return;
    }
    const after = rest.replace(/^[:：]\s*/, "").trim();
    if (tag.type !== "dialogue") return start(n, tag.type, null, [tag.inside, after].filter(Boolean).join(" "));
    const whole = tag.inside && !after ? tag.inside : rest;
    if (tag.inside && after) return start(n, "dialogue", unbold(tag.inside), after);
    const s = splitSpeaker(whole) ?? (tag.inside ? { name: tag.inside, text: "" } : null);
    start(n, "dialogue", s?.name ?? null, s ? s.text : whole.trim());
  };

  const lines = input.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/[\uFEFF\u200B]/g, "").split("\n");
  lines.forEach((raw, i) => {
    const inner = [...raw.matchAll(INNER_TAG)].map((m) => m.index).filter((at) => /[^\s\-•>*_\d.)]/.test(raw.slice(0, at)));
    if (!inner.length) return read(i + 1, raw);
    issue(i + 1, "note", `This line has ${inner.length + 1} tags in it, so it becomes ${inner.length + 1} blocks or headings.`);
    mixed.add(i + 1);
    [0, ...inner].forEach((at, k, all) => read(i + 1, raw.slice(at, all[k + 1])));
  });
  close();

  for (const s of scenes) if (!s.blocks.length) issue(s.line, "note", `The scene “${s.name || "without a name"}” has no lines under it. It is added empty.`);
  for (const i of issues) if (mixed.has(i.line)) i.fixes = [];
  issues.sort((a, b) => a.line - b.line);
  const blocks = scenes.flatMap((s) => s.blocks);
  const count = (t: BlockType) => blocks.filter((b) => b.type === t).length;
  return { scenes, issues, counts: { dialogue: count("dialogue"), narration: count("narration"), player: count("player"), blocks: blocks.length, scenes: scenes.length } };
}

/** Puts one line right in the pasted text. */
export function applyFix(input: string, line: number, replacement: string): string {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  lines[line - 1] = replacement;
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Who is speaking
// ---------------------------------------------------------------------------
export type SpeakerMatch = {
  key: string;
  /** As first written in the script. */
  name: string;
  count: number;
  /** The one character with this name. Null: none, or several. */
  characterId: string | null;
  /** Several characters share the name. */
  ambiguous: boolean;
  /** Characters it might mean, best first. Only offered, never chosen. */
  suggestions: string[];
};

export function matchSpeakers(parsed: ParsedScript, library: { id: string; name: string }[]): SpeakerMatch[] {
  const byName = new Map<string, { id: string; name: string }[]>();
  for (const c of library) byName.set(nameKey(c.name), [...(byName.get(nameKey(c.name)) ?? []), c]);
  const out = new Map<string, SpeakerMatch>();
  for (const b of parsed.scenes.flatMap((s) => s.blocks)) {
    if (b.type !== "dialogue" || !b.name) continue;
    const key = nameKey(b.name);
    const seen = out.get(key);
    if (seen) {
      seen.count++;
      continue;
    }
    const same = byName.get(key) ?? [];
    out.set(key, { key, name: b.name, count: 1, characterId: same.length === 1 ? same[0].id : null, ambiguous: same.length > 1, suggestions: same.length > 1 ? same.map((c) => c.id) : same.length ? [] : similar(key, library) });
  }
  return [...out.values()];
}

function similar(key: string, library: { id: string; name: string }[]): string[] {
  const words = new Set(key.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
  return library
    .map((c) => {
      const k = nameKey(c.name);
      const shared = k.split(/[^\p{L}\p{N}]+/u).some((w) => words.has(w));
      return { id: c.id, score: shared ? 0 : editDistance(key, k) };
    })
    .filter((c) => c.score <= Math.min(2, Math.floor(key.length / 3)))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map((c) => c.id);
}

/** What the creator decided for a name that isn't one of their characters: a character's id, the player, or nobody yet. */
export type SpeakerChoice = { characterId: string } | "player" | "empty";
export type SpeakerChoices = Record<string, SpeakerChoice | undefined>;

export const unresolvedSpeakers = (matches: SpeakerMatch[], choices: SpeakerChoices) => matches.filter((m) => !m.characterId && !choices[m.key]);

function toBlock(b: ParsedBlock, matches: Map<string, SpeakerMatch>, choices: SpeakerChoices): ScriptBlock {
  if (b.type !== "dialogue") return { ...newBlock(b.type), text: b.text };
  const key = b.name ? nameKey(b.name) : "";
  const choice = choices[key];
  const characterId = matches.get(key)?.characterId ?? (typeof choice === "object" ? choice.characterId : undefined);
  if (characterId) return { ...newBlock("dialogue", characterId), text: b.text };
  if (choice === "player") return { ...newBlock("player"), text: b.text };
  // No speaker yet: the editor asks for one and remembers what the script said.
  return { ...newBlock("dialogue"), text: b.text, ...(b.name ? { speakerHint: b.name.slice(0, 80) } : {}) };
}

// ---------------------------------------------------------------------------
// Where it goes
// ---------------------------------------------------------------------------
/**
 * Where one scene of the import goes: a new scene at the end of the story,
 * the end of a scene that is there already, or an untouched empty scene that
 * takes the heading's name.
 */
export type SceneTarget = { kind: "new" } | { kind: "append"; sceneId: string } | { kind: "fill"; sceneId: string };

const isUntouched = (s: ScriptScene) => !s.blocks.length && !s.background && !s.pictures && !s.layout && !s.audio && /^(scene \d+)?$/i.test(s.name.trim());

/**
 * A heading with the name of an existing scene continues that scene (unless
 * `asNew` lists its line). A name that comes back later in the same script is
 * a scene of its own, because a story plays from top to bottom.
 */
export function planScenes(parsed: ParsedScript, content: Pick<ScriptContent, "scenes">, currentSceneId: string, asNew: ReadonlySet<number> = new Set()): SceneTarget[] {
  const used = new Set<string>();
  const last = content.scenes.at(-1);
  return parsed.scenes.map((s, i): SceneTarget => {
    if (s.name === null) {
      used.add(currentSceneId);
      return { kind: "append", sceneId: currentSceneId };
    }
    const match = s.name && !asNew.has(s.line) ? content.scenes.findLast((x) => nameKey(x.name) === nameKey(s.name!)) : undefined;
    if (match && !used.has(match.id)) {
      used.add(match.id);
      return { kind: "append", sceneId: match.id };
    }
    if (i === 0 && last && isUntouched(last)) {
      used.add(last.id);
      return { kind: "fill", sceneId: last.id };
    }
    return { kind: "new" };
  });
}

/** Why it can't be imported as it is (too long), or null. */
export function importLimit(parsed: ParsedScript, plan: SceneTarget[], content: Pick<ScriptContent, "scenes">): string | null {
  if (countBlocks(content) + parsed.counts.blocks > MAX_BLOCKS) return `A story can have up to ${MAX_BLOCKS.toLocaleString("en")} blocks. Split this script over two stories.`;
  if (content.scenes.length + plan.filter((p) => p.kind === "new").length > MAX_SCENES) return `A story can have up to ${MAX_SCENES} scenes. Split this script over two stories.`;
  return null;
}

/** Whether every scene of this script is in the story already, line for line (it was probably imported before). */
export function alreadyImported(parsed: ParsedScript, content: Pick<ScriptContent, "scenes">): boolean {
  // A dialogue line can have become the player's (and the other way round), so only its text and narration count.
  const line = (b: { type: BlockType; text: string }) => `${b.type === "narration" ? "n" : "d"}:${b.text.trim()}\u0000`;
  const there = content.scenes.map((s) => `\u0000${s.blocks.map(line).join("")}`);
  const wanted = parsed.scenes.filter((s) => s.blocks.length).map((s) => `\u0000${s.blocks.map(line).join("")}`);
  return wanted.length > 0 && wanted.every((w) => there.some((t) => t.includes(w)));
}

export type ImportResult = {
  content: ScriptContent;
  /** Where to look first. */
  sceneId: string;
  blockIds: Set<string>;
  newSceneIds: Set<string>;
  /** Scenes that took a heading's name, with the name they had. */
  renamed: Record<string, string>;
};

/** Puts the import into the story. Nothing that was there is changed or moved. */
export function applyImport(content: ScriptContent, parsed: ParsedScript, plan: SceneTarget[], matches: SpeakerMatch[], choices: SpeakerChoices): ImportResult {
  const byKey = new Map(matches.map((m) => [m.key, m]));
  const scenes = [...content.scenes];
  const result: Omit<ImportResult, "content" | "sceneId"> = { blockIds: new Set(), newSceneIds: new Set(), renamed: {} };
  let first: string | null = null;
  parsed.scenes.forEach((s, i) => {
    const blocks = s.blocks.map((b) => toBlock(b, byKey, choices));
    blocks.forEach((b) => result.blockIds.add(b.id));
    const target = plan[i];
    if (target.kind === "new") {
      const made = newScene(s.name || `Scene ${scenes.length + 1}`, blocks);
      scenes.push(made);
      result.newSceneIds.add(made.id);
      first ??= made.id;
      return;
    }
    const at = scenes.findIndex((x) => x.id === target.sceneId);
    const was = scenes[at];
    if (target.kind === "fill" && s.name) result.renamed[was.id] = was.name;
    scenes[at] = { ...was, ...(target.kind === "fill" && s.name ? { name: s.name } : {}), blocks: [...was.blocks, ...blocks] };
    first ??= was.id;
  });
  return { ...result, content: { ...content, scenes }, sceneId: first ?? content.scenes[0].id };
}

/** Takes an import out again. Anything written since stays, also in a scene the import made. */
export function undoImport(content: ScriptContent, done: Pick<ImportResult, "blockIds" | "newSceneIds" | "renamed">): ScriptContent {
  const scenes = content.scenes
    .map((s) => ({ ...s, ...(s.id in done.renamed ? { name: done.renamed[s.id] } : {}), blocks: s.blocks.filter((b) => !done.blockIds.has(b.id)) }))
    .filter((s) => !done.newSceneIds.has(s.id) || s.blocks.length > 0);
  return scenes.length ? { ...content, scenes } : content;
}
