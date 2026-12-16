"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bookmark, BookOpen, Check, FastForward, GitBranch, History, Loader2, Play, RotateCcw, Send } from "lucide-react";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { DialogueBox } from "@/components/scene/dialogue-box";
import { VisualStage } from "@/components/scene/visual-stage";
import { Button, ButtonLink } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import type { UserSettings } from "@/lib/data/types";
import { branchStoryAction, playTurnAction } from "@/lib/story/actions";
import { ENDING_LABEL, type StoryMessage } from "@/lib/story/types";
import type { PlayView } from "@/lib/story/view";
import { cn } from "@/lib/utils/cn";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { resolveStage, type VisualInstruction } from "@/lib/visuals/resolve";
import { SavesModal } from "./saves-panel";
import { BacklogModal, RecapModal, StoryNotesModal } from "./story-panels";

const MAX_FREE_TEXT = 500;
const NAME_COLORS = [
  "linear-gradient(90deg,#e0558f,#9b5de5)",
  "linear-gradient(90deg,#3a86ff,#6f5cf2)",
  "linear-gradient(90deg,#f08a24,#e0558f)",
  "linear-gradient(90deg,#16a37f,#3a86ff)",
  "linear-gradient(90deg,#b4508c,#f08a24)",
];
const PLAYER_COLOR = "linear-gradient(90deg,#4b5563,#6b7280)";

type Input =
  | { type: "opening" }
  | { type: "choice"; index: number; expectedTurn: number }
  | { type: "free"; text: string; expectedTurn: number }
  | { type: "continue"; expectedTurn: number };

/**
 * The visual novel screen. Shows the beats of the latest turn one at a time
 * (typewriter, click or Space to advance), then the choices and a free-text
 * box. Each action is one server round-trip that saves the whole turn; the
 * page then re-renders from the database.
 */
/** Show the recap when the story was last played longer ago than this. */
const RECAP_AFTER_MS = 30 * 60 * 1000;

export function PlayScreen({ view, catalog, settings }: { view: PlayView; catalog: VisualCatalog; settings: UserSettings }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<{ message: string; retry: Input | null; conflict: boolean } | null>(null);
  const [usedMemoryIds, setUsedMemoryIds] = useState<string[]>([]);
  const [savedTurn, setSavedTurn] = useState<number | null>(null);
  const [panel, setPanel] = useState<"backlog" | "notes" | "recap" | "saves" | null>(null);
  // A closing dialog reports its close even when another panel replaced it: only clear our own.
  const closePanel = (which: "backlog" | "notes" | "recap" | "saves") => setPanel((p) => (p === which ? null : p));
  // Coming back to a story after a while: show "Previously…" once per browser session.
  const [arrival] = useState(() => ({ id: view.session.id, turn: view.session.turn, lastPlayedAt: view.session.lastPlayedAt }));
  const recapFor = arrival.turn >= 2 && view.session.status === "active" ? arrival.id : null;
  useEffect(() => {
    if (!recapFor || Date.now() - Date.parse(arrival.lastPlayedAt) < RECAP_AFTER_MS) return;
    const key = `recap-seen:${recapFor}`;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch {
      return;
    }
    const t = setTimeout(() => {
      sessionStorage.setItem(key, "1");
      setPanel("recap");
    }, 0);
    return () => clearTimeout(t);
  }, [recapFor, arrival.lastPlayedAt]);
  const [draft, setDraft] = useState("");
  const [auto, setAuto] = useState(false);

  const turn = view.session.turn;
  const beats = useMemo(() => view.messages.filter((m) => m.turn === turn && m.kind !== "system"), [view.messages, turn]);
  const [pos, setPos] = useState({ turn, index: 0, revealed: -1 });
  const index = pos.turn === turn ? Math.min(pos.index, Math.max(0, beats.length - 1)) : 0;
  const revealed = pos.turn === turn ? pos.revealed : -1;
  const beat: StoryMessage | undefined = beats[index];
  const atEnd = !beats.length || (index >= beats.length - 1 && revealed >= index);
  const cps = settings.reduceMotion ? 0 : settings.textSpeed;

  const colorOf = useMemo(() => {
    const m = new Map(view.cast.map((c, i) => [c.characterId, NAME_COLORS[i % NAME_COLORS.length]]));
    return (id: string | null) => (id ? m.get(id) : undefined);
  }, [view.cast]);

  // Stage for the current beat: the saved stage, with the speaker's
  // expression from this line of dialogue.
  const stage = useMemo(() => {
    const base: VisualInstruction = view.session.stage ?? { characters: [] };
    const ins: VisualInstruction =
      beat?.speakerId && beat.expression
        ? { ...base, characters: base.characters.map((c) => (c.character === beat.speakerId ? { ...c, expression: beat.expression } : c)) }
        : base;
    return resolveStage(ins, catalog, { currentLocationId: view.session.locationId });
  }, [view.session.stage, view.session.locationId, beat, catalog]);

  const reveal = useCallback(() => setPos({ turn, index, revealed: index }), [turn, index]);
  const advance = useCallback(() => {
    if (!beat) return;
    if (revealed < index) reveal();
    else if (index < beats.length - 1) setPos({ turn, index: index + 1, revealed: cps <= 0 ? index + 1 : -1 });
  }, [beat, revealed, index, beats.length, turn, cps, reveal]);

  const skip = useCallback(() => {
    if (beats.length) setPos({ turn, index: beats.length - 1, revealed: beats.length - 1 });
  }, [beats.length, turn]);

  const send = useCallback(
    (input: Input) => {
      setError(null);
      startTransition(async () => {
        const res = await playTurnAction(view.session.id, input);
        if (!res.ok) {
          const conflict = /another tab|moved on/i.test(res.error);
          setError({ message: res.error, retry: conflict ? null : input, conflict });
          return;
        }
        setUsedMemoryIds(res.data.usedMemoryIds);
        setSavedTurn(res.data.turn);
        if (input.type === "free") setDraft("");
        router.refresh();
      });
    },
    [view.session.id, router],
  );

  // Space / Enter advance, unless typing or a dialog is open.
  const advanceRef = useRef(advance);
  useEffect(() => {
    advanceRef.current = advance;
  }, [advance]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, button, a, dialog") || t.isContentEditable)) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        advanceRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto mode: move on by itself once a line is fully shown.
  useEffect(() => {
    if (!auto || !beat || revealed < index || index >= beats.length - 1 || panel) return;
    const t = setTimeout(() => advanceRef.current(), settings.autoAdvanceDelayMs);
    return () => clearTimeout(t);
  }, [auto, beat, revealed, index, beats.length, panel, settings.autoAdvanceDelayMs]);

  const location = view.locations.find((l) => l.id === view.session.locationId);
  const chapter = view.chapters.at(-1);
  // The chapter that this turn just closed, if any.
  const justClosed = chapter && chapter.startedTurn === turn + 1 ? view.chapters.at(-2) : undefined;
  const ended = view.session.status !== "active";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5" data-testid="play-screen" data-turn={turn}>
      <header className="flex flex-wrap items-center gap-2">
        <Link href="/stories" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Stories
        </Link>
        <div className="min-w-0 flex-1 basis-[calc(100%-8rem)] sm:basis-0">
          <h1 className="truncate font-display text-lg font-semibold text-ink">{view.session.title}</h1>
          <p className="text-xs text-ink-faint" data-testid="play-status">
            {chapter && `Chapter ${chapter.index} · `}Turn {turn}
            {location && ` · ${location.name}`}
            {ended && " · The end"}
            {view.session.parentId && (
              <Link href={`/play/${view.session.parentId}`} className="ml-2 text-accent hover:underline">
                Open the original
              </Link>
            )}
            {savedTurn === turn && (
              <span className="ml-2 inline-flex items-center gap-1 text-success">
                <Check className="h-3 w-3" /> Saved
              </span>
            )}
          </p>
        </div>
        <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto" data-testid="play-toolbar">
          <Button
            variant={auto ? "primary" : "secondary"}
            size="sm"
            icon={<Play className="h-4 w-4" />}
            onClick={() => setAuto((a) => !a)}
            aria-pressed={auto}
            aria-label="Auto"
          >
            <span className="hidden sm:inline">Auto</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<FastForward className="h-4 w-4" />} onClick={skip} disabled={atEnd} aria-label="Skip to choices">
            <span className="hidden sm:inline">Skip</span>
          </Button>
          <ConfirmButton
            variant="secondary"
            icon={<GitBranch className="h-4 w-4" />}
            title="Branch this story?"
            body="This saves a copy of the story exactly as it is now, with every memory, relationship and choice, and continues in the copy. The original stays at this point, so you can come back and choose differently."
            confirmLabel="Branch"
            confirmVariant="primary"
            ariaLabel="Branch"
            disabled={pending || turn === 0 || ended}
            onConfirm={async () => {
              const res = await branchStoryAction(view.session.id);
              if (res && !res.ok) setError({ message: res.error, retry: null, conflict: false });
            }}
          >
            <span className="hidden sm:inline">Branch</span>
          </ConfirmButton>
          <Button variant="secondary" size="sm" icon={<Bookmark className="h-4 w-4" />} onClick={() => setPanel("saves")} aria-label="Saves">
            <span className="hidden sm:inline">Saves</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<History className="h-4 w-4" />} onClick={() => setPanel("backlog")} aria-label="Backlog">
            <span className="hidden sm:inline">Backlog</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<BookOpen className="h-4 w-4" />} onClick={() => setPanel("notes")} aria-label="Story notes">
            <span className="hidden sm:inline">Story notes</span>
          </Button>
        </div>
      </header>

      <div className="relative">
<ErrorBoundary
          label="stage"
          resetKey={`${turn}:${index}`}
          fallback={
            <div className="grid aspect-video max-h-[62dvh] w-full place-items-center rounded-2xl bg-gradient-to-br from-violet/40 to-accent/30 text-sm text-white/80" data-testid="stage-fallback">
              The stage couldn&rsquo;t be drawn. The story continues below.
            </div>
          }
        >
                  <VisualStage stage={stage} speakingId={beat?.kind === "dialogue" ? beat.speakerId : null} motion={!settings.reduceMotion} className="max-h-[62dvh]">
          <button
            type="button"
            aria-label="Next line"
            className="absolute inset-0 z-[5] cursor-pointer"
            onClick={advance}
            disabled={!beat || atEnd}
            tabIndex={-1}
          />
        </VisualStage>
        </ErrorBoundary>
      </div>

      <div style={{ fontSize: `${settings.dialogueFontScale}em` }}>
        {beat ? (
          <div role="button" tabIndex={0} onClick={advance} className="cursor-pointer select-none" aria-label="Dialogue. Click to continue." data-testid="dialogue">
            <DialogueBox
              speaker={beat.kind === "player" ? view.protagonistName : (beat.speakerName ?? undefined)}
              speakerColor={beat.kind === "player" ? PLAYER_COLOR : colorOf(beat.speakerId)}
              kind={beat.kind === "narration" || beat.kind === "system" ? "narration" : beat.kind === "thought" ? "thought" : "dialogue"}
            >
              <Typewriter
                key={beat.seq}
                text={beat.content}
                cps={cps}
                full={revealed >= index}
                onDone={reveal}
              />
              <span className="sr-only">{beat.content}</span>
              <p className="mt-2 text-right text-[11px] uppercase tracking-widest text-white/40" aria-hidden>
                {index + 1} / {beats.length}
              </p>
            </DialogueBox>
          </div>
        ) : (
          <DialogueBox kind="narration">
            {turn === 0 ? "The story hasn't begun yet." : "The scene is quiet."}
          </DialogueBox>
        )}
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          <p className="flex-1">{error.message}</p>
          {error.retry && (
            <Button variant="danger" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={() => send(error.retry!)} disabled={pending}>
              Try again
            </Button>
          )}
          {error.conflict && (
            <Button variant="danger" size="sm" onClick={() => { setError(null); router.refresh(); }}>
              Reload
            </Button>
          )}
        </div>
      )}

      {pending ? (
        <p className="flex items-center justify-center gap-2 py-4 text-sm text-ink-muted" role="status" data-testid="story-thinking">
          <Loader2 className="h-4 w-4 animate-spin" /> The story continues…
        </p>
      ) : ended && atEnd ? (
        <EndingCard view={view} onLookBack={() => setPanel("backlog")} onSaves={() => setPanel("saves")} />
      ) : ended ? (
        <p className="py-2 text-center text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
      ) : turn === 0 ? (
        <div className="flex justify-center py-2">
          <Button size="lg" onClick={() => send({ type: "opening" })}>
            Begin the story
          </Button>
        </div>
      ) : atEnd ? (
        <>
          {justClosed && (
            <div className="vn-panel rounded-2xl px-6 py-5 text-center" data-testid="chapter-card" role="status">
              <p className="text-xs uppercase tracking-[0.3em] text-accent">Chapter {justClosed.index} complete</p>
              <p className="mt-1 font-display text-2xl font-semibold text-ink">{justClosed.title}</p>
              {justClosed.summary && <p className="mx-auto mt-2 max-w-2xl text-sm text-ink-muted">{justClosed.summary}</p>}
              <p className="mt-3 text-xs text-ink-faint">Chapter {justClosed.index + 1} begins with your next move.</p>
            </div>
          )}
          <ActionPanel
          choices={view.session.pendingChoices}
          draft={draft}
          setDraft={setDraft}
          onChoice={(i) => send({ type: "choice", index: i, expectedTurn: turn })}
          onFree={(text) => send({ type: "free", text, expectedTurn: turn })}
          onContinue={() => send({ type: "continue", expectedTurn: turn })}
          />
        </>
      ) : (
        <p className="py-2 text-center text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
      )}

      <BacklogModal
        open={panel === "backlog"}
        onClose={() => closePanel("backlog")}
        view={view}
        branching={pending}
        onBranch={(t) =>
          startTransition(async () => {
            setPanel(null);
            const res = await branchStoryAction(view.session.id, t);
            if (res && !res.ok) setError({ message: res.error, retry: null, conflict: false });
          })
        }
      />
      <StoryNotesModal
        open={panel === "notes"}
        onClose={() => closePanel("notes")}
        view={view}
        usedMemoryIds={usedMemoryIds}
        showValues={settings.showRelationshipHud}
        onRecap={() => setPanel("recap")}
      />
      <RecapModal open={panel === "recap"} onClose={() => closePanel("recap")} view={view} />
      <SavesModal open={panel === "saves"} onClose={() => closePanel("saves")} view={view} />
    </div>
  );
}

function EndingCard({ view, onLookBack, onSaves }: { view: PlayView; onLookBack: () => void; onSaves: () => void }) {
  const ending = view.session.ending;
  return (
    <div className="vn-panel rounded-2xl px-6 py-6 text-center" data-testid="ending-card" data-kind={ending?.kind ?? ""} role="status">
      <p className="text-xs uppercase tracking-[0.3em] text-accent">{ending ? ENDING_LABEL[ending.kind] : "The end"}</p>
      <p className="mt-1 font-display text-3xl font-semibold text-ink">{ending?.title ?? "This story has ended"}</p>
      {ending?.epilogue && <p className="mx-auto mt-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">{ending.epilogue}</p>}
      <p className="mt-4 text-xs text-ink-faint">
        Every ending comes from the choices you made. To find another, branch from an earlier turn: this ending stays as it is.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button size="sm" icon={<History className="h-4 w-4" />} onClick={onLookBack}>
          Choose differently
        </Button>
        {view.saves.length > 0 && (
          <Button size="sm" variant="secondary" icon={<Bookmark className="h-4 w-4" />} onClick={onSaves}>
            Load a save
          </Button>
        )}
        {view.session.scenarioId && (
          <ButtonLink href={`/scenarios/${view.session.scenarioId}`} variant="secondary" size="sm">
            Endings you&rsquo;ve found
          </ButtonLink>
        )}
      </div>
    </div>
  );
}

function ActionPanel({
  choices,
  draft,
  setDraft,
  onChoice,
  onFree,
  onContinue,
}: {
  choices: string[];
  draft: string;
  setDraft: (v: string) => void;
  onChoice: (i: number) => void;
  onFree: (text: string) => void;
  onContinue: () => void;
}) {
  const text = draft.trim();
  return (
    <div className="grid gap-3" data-testid="action-panel">
      {choices.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Choices">
          {choices.map((c, i) => (
            <button
              key={`${i}-${c}`}
              type="button"
              onClick={() => onChoice(i)}
              className="vn-panel rounded-xl px-4 py-3 text-left text-sm text-ink transition hover:-translate-y-0.5 hover:border-accent hover:shadow-glow"
              data-testid="choice"
            >
              <span className="mr-2 font-display text-accent">{i + 1}.</span>
              {c}
            </button>
          ))}
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text) onFree(text);
        }}
      >
        <label className="block flex-1">
          <span className="sr-only">Say or do something</span>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_FREE_TEXT))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (text) onFree(text);
              }
            }}
            rows={2}
            maxLength={MAX_FREE_TEXT}
            placeholder="Or write what you say or do…"
            className="vn-panel block w-full resize-none rounded-xl px-4 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </label>
        <Button type="submit" disabled={!text} icon={<Send className="h-4 w-4" />} aria-label="Send" className="mb-1">
          Send
        </Button>
      </form>
      <div className="flex justify-between text-xs text-ink-faint">
        <span>{draft.length}/{MAX_FREE_TEXT}</span>
        <button type="button" onClick={onContinue} className="underline-offset-2 hover:text-ink hover:underline">
          Stay quiet and let the scene continue
        </button>
      </div>
    </div>
  );
}

/** Reveals text at `cps` characters per second; `full` shows it all at once. */
function Typewriter({ text, cps, full, onDone }: { text: string; cps: number; full: boolean; onDone: () => void }) {
  const [n, setN] = useState(0);
  const done = full || cps <= 0 || n >= text.length;
  useEffect(() => {
    if (done) return;
    const step = Math.max(1, Math.round(cps / 30));
    const t = setTimeout(() => {
      const next = Math.min(text.length, n + step);
      setN(next);
      if (next >= text.length) onDone();
    }, 1000 / 30);
    return () => clearTimeout(t);
  }, [n, done, cps, text.length, onDone]);
  return (
    <span aria-hidden data-testid="dialogue-text" data-text={text} data-done={done || undefined} className={cn(!done && "after:ml-0.5 after:content-['▍']")}>
      {done ? text : text.slice(0, n)}
    </span>
  );
}
