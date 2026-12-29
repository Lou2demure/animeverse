"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, FileText, Info, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { defaultImage } from "@/lib/scripts/compile";
import type { ScriptContent } from "@/lib/scripts/format";
import {
  alreadyImported,
  applyFix,
  applyImport,
  IMPORT_EXAMPLE,
  importLimit,
  matchSpeakers,
  nameKey,
  parseImport,
  planScenes,
  unresolvedSpeakers,
  type ImportIssue,
  type ImportResult,
  type ParsedBlock,
  type SpeakerChoice,
  type SpeakerChoices,
  type SpeakerMatch,
} from "@/lib/scripts/import";
import { cn } from "@/lib/utils/cn";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { BLOCK_ICON } from "./block-card";
import { Portrait } from "./pickers";

type Library = VisualCatalog["characters"];

/** Rows drawn at first; a very long script is drawn in full only when asked. */
const PREVIEW_ROWS = 120;
const PREVIEW_ISSUES = 8;

const FORMATS: [string, string][] = [
  ["[Character] Name: text", "a character speaks"],
  ["[Scene Narration] text", "describes what happens"],
  ["[Player] text", "the player speaks"],
  ["[Scene: Name]", "everything after it goes into that scene"],
];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/**
 * Import Script: paste a whole script, see the blocks it becomes, and add
 * them to the story. Nothing changes until it is confirmed; closing the
 * window keeps the pasted text for the next time it is opened.
 */
export function ImportDialog({
  open,
  onClose,
  content,
  currentSceneId,
  library,
  playerName,
  onImport,
}: {
  open: boolean;
  onClose: () => void;
  content: ScriptContent;
  currentSceneId: string;
  /** All of the user's characters. */
  library: Library;
  playerName: string;
  onImport: (result: ImportResult, summary: string) => void;
}) {
  const [text, setText] = useState("");
  const [choices, setChoices] = useState<SpeakerChoices>({});
  return (
    <Modal open={open} onClose={onClose} title="Import script" className="!w-[min(96vw,1180px)]">
      {open && (
        <ImportForm
          {...{ text, setText, choices, setChoices, content, currentSceneId, library, playerName, onClose }}
          onImport={(result, summary) => {
            setText("");
            setChoices({});
            onImport(result, summary);
            onClose();
          }}
        />
      )}
    </Modal>
  );
}

function ImportForm({
  text,
  setText,
  choices,
  setChoices,
  content,
  currentSceneId,
  library,
  playerName,
  onClose,
  onImport,
}: Omit<React.ComponentProps<typeof ImportDialog>, "open"> & {
  text: string;
  setText: (t: string) => void;
  choices: SpeakerChoices;
  setChoices: React.Dispatch<React.SetStateAction<SpeakerChoices>>;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const submitted = useRef(false);
  const [asNew, setAsNew] = useState<ReadonlySet<number>>(new Set());
  const [again, setAgain] = useState(false);
  // Typing stays quick with a very long script; the preview follows a moment later.
  const shown = useDeferredValue(text);

  const parsed = useMemo(() => parseImport(shown, library.map((c) => c.name)), [shown, library]);
  const matches = useMemo(() => matchSpeakers(parsed, library), [parsed, library]);
  const plan = useMemo(() => planScenes(parsed, content, currentSceneId, asNew), [parsed, content, currentSceneId, asNew]);
  const seenBefore = useMemo(() => alreadyImported(parsed, content), [parsed, content]);
  const limit = importLimit(parsed, plan, content);
  const open = unresolvedSpeakers(matches, choices);
  const leftOut = parsed.issues.filter((i) => i.kind === "error").length;
  const { counts } = parsed;
  const empty = !shown.trim();
  const ready = counts.scenes > 0 && !open.length && !limit && (!seenBefore || again) && shown === text;

  const showLine = (line: number) => {
    const el = box.current;
    if (!el) return;
    const lines = text.split("\n");
    const from = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(from, from + (lines[line - 1]?.length ?? 0));
    el.scrollTop = Math.max(0, (el.scrollHeight * (line - 1)) / lines.length - el.clientHeight / 3);
  };

  const submit = () => {
    // A double click must not add everything twice.
    if (!ready || submitted.current) return;
    submitted.current = true;
    const result = applyImport(content, parsed, plan, matches, choices);
    onImport(result, `Imported ${plural(counts.blocks, "block")}${result.newSceneIds.size ? ` and ${plural(result.newSceneIds.size, "new scene")}` : ""}.`);
  };

  return (
    <div data-testid="import-dialog">
      <div className="grid gap-5 p-5 lg:grid-cols-2">
        <div className="grid min-w-0 content-start gap-3">
          <label htmlFor="import-text" className="text-sm text-ink">
            Paste your whole script. Every tag starts a new block.
          </label>
          <textarea
            id="import-text"
            ref={box}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setAgain(false);
            }}
            placeholder={IMPORT_EXAMPLE}
            spellCheck={false}
            className="block h-64 w-full resize-y rounded-xl border border-line bg-bg-elevated/70 px-4 py-3 font-mono text-[13px] leading-relaxed text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 lg:h-[46vh]"
          />
          <details className="group rounded-xl border border-line px-4 py-3 text-sm" open={empty || undefined}>
            <summary className="flex cursor-pointer list-none items-center gap-2 text-ink-muted hover:text-ink [&::-webkit-details-marker]:hidden">
              <Info className="h-4 w-4 text-accent" aria-hidden /> How to write it
              <ChevronDown className="ml-auto h-4 w-4 transition group-open:rotate-180" aria-hidden />
            </summary>
            <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[auto_1fr]">
              {FORMATS.map(([tag, what]) => (
                <div key={tag} className="contents">
                  <dt className="font-mono text-ink">{tag}</dt>
                  <dd className="text-ink-muted max-sm:mb-1.5">{what}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-ink-muted">Names are matched with your characters. Text without a tag continues the block above it. You choose the artwork afterwards.</p>
            {empty && (
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => setText(IMPORT_EXAMPLE)}>
                Try the example
              </Button>
            )}
          </details>
        </div>

        <div className="grid min-w-0 content-start gap-4">
          {empty ? (
            <div className="grid place-items-center rounded-2xl border border-dashed border-line-strong px-6 py-14 text-center">
              <FileText className="mb-3 h-7 w-7 text-accent" aria-hidden />
              <p className="font-display text-lg text-ink">Your blocks show up here</p>
              <p className="mt-1 max-w-xs text-sm text-ink-muted">You can check everything before it is added to the story.</p>
            </div>
          ) : (
            <>
              <ul className="flex flex-wrap gap-2 text-xs" data-testid="import-counts" aria-label="What was found">
                {[
                  plural(counts.scenes, "scene"),
                  plural(counts.dialogue, "dialogue block"),
                  plural(counts.narration, "narration block"),
                  plural(counts.player, "player block"),
                ].map((t) => (
                  <li key={t} className="rounded-full bg-accent-soft px-3 py-1 tabular-nums text-ink">
                    {t}
                  </li>
                ))}
              </ul>
              {limit && (
                <p role="alert" className="text-sm text-danger">
                  {limit}
                </p>
              )}
              {seenBefore && (
                <div role="alert" className="grid gap-2 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm text-ink" data-testid="import-again">
                  This script is already in your story. Importing it again adds everything a second time.
                  <label className="flex cursor-pointer items-center gap-2 text-xs">
                    <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" /> Import it again anyway
                  </label>
                </div>
              )}
              <Speakers matches={matches} library={library} playerName={playerName} choices={choices} onChoose={(key, c) => setChoices((all) => ({ ...all, [key]: c }))} />
              <Issues issues={parsed.issues} onShow={showLine} onFix={(line, to) => setText(applyFix(text, line, to))} />
              <Preview
                {...{ parsed, plan, asNew, content, matches, choices, library, playerName }}
                onTarget={(line, isNew) =>
                  setAsNew((s) => {
                    const next = new Set(s);
                    if (isNew) next.add(line);
                    else next.delete(line);
                    return next;
                  })
                }
              />
            </>
          )}
        </div>
      </div>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-strong px-5 py-3">
        <p className="mr-auto min-w-0 text-xs text-ink-muted" role="status">
          {open.length > 0 ? `Choose who ${open.length === 1 ? `“${open[0].name}” is` : `${open.length} names are`} first.` : leftOut > 0 ? `${plural(leftOut, "line")} can’t be imported yet and will be left out.` : ""}
        </p>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={!ready}>
          {counts.blocks || !counts.scenes ? `Import ${plural(counts.blocks, "block")}` : `Import ${plural(counts.scenes, "scene")}`}
        </Button>
      </div>
    </div>
  );
}

/** Names that aren't one of the user's characters: each needs an answer, and none is ever guessed. */
function Speakers({ matches, library, playerName, choices, onChoose }: { matches: SpeakerMatch[]; library: Library; playerName: string; choices: SpeakerChoices; onChoose: (key: string, c: SpeakerChoice | undefined) => void }) {
  const byId = new Map(library.map((c) => [c.id, c]));
  const unknown = matches.filter((m) => !m.characterId);
  const found = matches.length - unknown.length;
  if (!matches.length) return null;
  return (
    <section className="grid gap-2" data-testid="import-speakers">
      {found > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-ink-muted">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
          {matches
            .filter((m) => m.characterId)
            .map((m) => byId.get(m.characterId!)?.name)
            .join(", ")}{" "}
          {found === 1 ? "is one of your characters" : "are your characters"}
        </p>
      )}
      {unknown.map((m) => {
        const choice = choices[m.key];
        const value = typeof choice === "object" ? choice.characterId : (choice ?? "");
        const rest = library.filter((c) => !m.suggestions.includes(c.id));
        // Two characters can share a name; their artwork count tells them apart.
        const label = (c: Library[number]) => (m.ambiguous ? `${c.name} (${plural(c.images.length, "image")})` : c.name);
        return (
          <div key={m.key} className={cn("grid gap-2 rounded-xl border px-4 py-3 text-sm", choice ? "border-line" : "border-gold/50 bg-gold/10")} data-testid="import-unmatched">
            <label htmlFor={`who-${m.key}`} className="flex items-start gap-1.5 text-ink">
              {!choice && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />}
              <span>
                {m.ambiguous ? `You have more than one character called “${m.name}”.` : `“${m.name}” isn’t one of your characters.`} Who says {m.count === 1 ? "this line" : `these ${m.count} lines`}?
              </span>
            </label>
            <select
              id={`who-${m.key}`}
              value={value}
              onChange={(e) => {
                const v = e.target.value;
                onChoose(m.key, v === "" ? undefined : v === "player" || v === "empty" ? v : { characterId: v });
              }}
              className="w-full cursor-pointer rounded-lg border border-line bg-bg-elevated/70 px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            >
              <option value="">Choose…</option>
              {m.suggestions.length > 0 && (
                <optgroup label={m.ambiguous ? "Characters with this name" : "Did you mean"}>
                  {m.suggestions.map((id) => byId.get(id)).map((c) => c && <option key={c.id} value={c.id}>{label(c)}</option>)}
                </optgroup>
              )}
              {rest.length > 0 && (
                <optgroup label="Your characters">
                  {rest.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Or">
                <option value="player">The player ({playerName})</option>
                <option value="empty">Decide later, leave the speaker empty</option>
              </optgroup>
            </select>
          </div>
        );
      })}
    </section>
  );
}

const ISSUE_ICON = { error: XCircle, warning: AlertTriangle, note: Info } as const;
const ISSUE_TONE = { error: "text-danger", warning: "text-gold", note: "text-ink-muted" } as const;

function Issues({ issues, onShow, onFix }: { issues: ImportIssue[]; onShow: (line: number) => void; onFix: (line: number, to: string) => void }) {
  const [all, setAll] = useState(false);
  if (!issues.length) return null;
  const rank = { error: 0, warning: 1, note: 2 };
  const sorted = issues.toSorted((a, b) => rank[a.kind] - rank[b.kind] || a.line - b.line);
  const list = all ? sorted : sorted.slice(0, PREVIEW_ISSUES);
  return (
    <section aria-label="Things to check" className="grid gap-1.5" data-testid="import-issues">
      <ul className="grid gap-1.5">
        {list.map((x, i) => {
          const Icon = ISSUE_ICON[x.kind];
          return (
            <li key={`${x.line}-${i}`} data-kind={x.kind} className="flex items-start gap-2 text-xs">
              <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", ISSUE_TONE[x.kind])} aria-label={x.kind === "error" ? "Left out" : x.kind === "warning" ? "Check this" : "Note"} />
              <span className="min-w-0 flex-1 text-ink-muted">
                <button type="button" onClick={() => onShow(x.line)} className="mr-1 font-medium text-accent hover:underline">
                  Line {x.line}
                </button>
                {x.message}
                {x.fixes.map((f) => (
                  <button key={f.label} type="button" onClick={() => onFix(x.line, f.line)} className="ml-1.5 rounded-full border border-line px-2 py-0.5 text-ink transition hover:border-accent">
                    {f.label}
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {sorted.length > list.length && (
        <button type="button" onClick={() => setAll(true)} className="justify-self-start text-xs text-accent hover:underline">
          Show {sorted.length - list.length} more
        </button>
      )}
    </section>
  );
}

function blocksBefore({ scenes }: ReturnType<typeof parseImport>): number[] {
  const out: number[] = [];
  let n = 0;
  for (const s of scenes) {
    out.push(n);
    n += Math.max(1, s.blocks.length);
  }
  return out;
}

function Preview({
  parsed,
  plan,
  asNew,
  content,
  matches,
  choices,
  library,
  playerName,
  onTarget,
}: {
  parsed: ReturnType<typeof parseImport>;
  plan: ReturnType<typeof planScenes>;
  /** Headings the creator wants as new scenes although a scene has that name. */
  asNew: ReadonlySet<number>;
  content: ScriptContent;
  matches: SpeakerMatch[];
  choices: SpeakerChoices;
  library: Library;
  playerName: string;
  onTarget: (line: number, isNew: boolean) => void;
}) {
  const [all, setAll] = useState(false);
  const byId = new Map(library.map((c) => [c.id, c]));
  const byKey = new Map(matches.map((m) => [m.key, m]));
  const speaker = (b: ParsedBlock): { name: string; character?: Library[number]; open?: boolean } => {
    if (b.type === "player") return { name: playerName };
    if (!b.name) return { name: "No speaker yet", open: true };
    const key = nameKey(b.name);
    const choice = choices[key];
    if (!byKey.get(key)?.characterId && choice === "player") return { name: playerName };
    const character = byId.get(byKey.get(key)?.characterId ?? (typeof choice === "object" ? choice.characterId : ""));
    return character ? { name: character.name, character } : { name: b.name, open: true };
  };
  const nameOf = (id: string) => {
    const i = content.scenes.findIndex((s) => s.id === id);
    return content.scenes[i]?.name.trim() || `Scene ${i + 1}`;
  };
  /** How many blocks come before each scene, so that a long script is cut off after the first rows. */
  const before = blocksBefore(parsed);
  const total = parsed.counts.blocks;
  return (
    <section aria-label="Preview" className="grid gap-4" data-testid="import-preview">
      {parsed.scenes.map((s, i) => {
        const left = all ? Infinity : PREVIEW_ROWS - before[i];
        if (left <= 0) return null;
        const rows = s.blocks.slice(0, left);
        const target = plan[i];
        const existing = target.kind === "append" ? target.sceneId : null;
        const known = s.name !== null && (!!existing || asNew.has(s.line));
        return (
          <div key={`${s.line}-${i}`} className="grid gap-1.5" data-testid="import-scene">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="min-w-0 truncate font-display text-base text-ink">{s.name === null ? nameOf(existing!) : s.name || "Scene without a name"}</h3>
              {known ? (
                <select
                  aria-label={`Where ${s.name} goes`}
                  value={existing ? "append" : "new"}
                  onChange={(e) => onTarget(s.line, e.target.value === "new")}
                  className="cursor-pointer rounded-lg border border-line bg-bg-elevated/70 px-2 py-1 text-xs text-ink-muted focus:border-accent focus:outline-none"
                >
                  <option value="append">Added to the end of your scene with this name</option>
                  <option value="new">Added as a new scene</option>
                </select>
              ) : (
                <span className="text-xs text-ink-faint">{existing ? "Added to the end of the open scene" : "New scene"}</span>
              )}
            </div>
            <ol className="grid gap-1.5">
              {rows.map((b, k) => {
                const Icon = BLOCK_ICON[b.type];
                const who = b.type === "narration" ? null : speaker(b);
                return (
                  <li key={k} data-type={b.type} className="flex items-start gap-2.5 rounded-xl border border-line px-3 py-2" data-testid="import-row">
                    {who?.character ? (
                      <Portrait src={defaultImage(who.character.images)?.thumb} name={who.character.name} className="h-7 w-7 rounded-lg" />
                    ) : (
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                        <Icon className="h-3.5 w-3.5" aria-hidden />
                      </span>
                    )}
                    <span className="min-w-0 text-sm">
                      {who && <span className={cn("mr-1.5 font-medium", who.open ? "text-gold" : "text-ink")}>{who.name}</span>}
                      <span className={cn("line-clamp-3 whitespace-pre-line break-words text-ink-muted", b.type === "narration" && "italic")}>{b.text}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
      {!all && total > PREVIEW_ROWS && (
        <Button size="sm" variant="secondary" className="justify-self-start" onClick={() => setAll(true)}>
          Show all {total.toLocaleString("en")} blocks
        </Button>
      )}
    </section>
  );
}
