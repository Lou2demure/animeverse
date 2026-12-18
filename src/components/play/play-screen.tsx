"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bookmark, BookOpen, Check, FastForward, FileText, GitBranch, History, Loader2, Play, RotateCcw, Send, Sparkles } from "lucide-react";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { ChoiceList } from "@/components/scene/choice-list";
import { VnScene } from "@/components/scene/vn-scene";
import { Button, ButtonLink } from "@/components/ui/button";
import type { UserSettings } from "@/lib/data/types";
import { branchStoryAction, convertPlaythroughAction, playTurnAction } from "@/lib/story/actions";
import { Badge } from "@/components/ui/panel";
import { ENDING_LABEL, type StoryMessage } from "@/lib/story/types";
import type { PlayView } from "@/lib/story/view";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { PLAYER_NAME_COLOR, type DialogueTheme } from "@/lib/visuals/display";
import { resolveStage, type VisualInstruction } from "@/lib/visuals/resolve";
import { SavesModal } from "./saves-panel";
import { AudioMenuButton } from "@/components/audio/audio-menu-button";
import { SceneAudio } from "@/components/audio/scene-audio";
import { resolveSceneAudio, type ResolvedSceneAudio } from "@/lib/audio/schemas";
import { BacklogModal, RecapModal, StoryNotesModal } from "./story-panels";
import { CharacterVoice, LineVoiceControl, type VoiceLibrary } from "@/components/audio/character-voice";
import { getAudioEngine } from "@/lib/audio/engine";
import { assignStoryLineVoiceAction } from "@/lib/voice/actions";

const MAX_FREE_TEXT = 500;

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

export function PlayScreen({
  view,
  catalog,
  settings,
  carriedMusic = null,
  voices = {},
}: {
  view: PlayView;
  catalog: VisualCatalog;
  settings: UserSettings;
  /** Music still playing from an earlier scene, for a scene set to "keep playing" (e.g. after a reload). */
  carriedMusic?: ResolvedSceneAudio["music"] | null;
  /** Each cast member's voice clips (characters without clips simply don't speak). */
  voices?: VoiceLibrary;
}) {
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
  const [converted, setConverted] = useState<{ id: string; created: boolean } | null>(null);
  const [converting, startConverting] = useTransition();
  const convert = useCallback(
    (open: boolean) =>
      startConverting(async () => {
        setError(null);
        const res = await convertPlaythroughAction(view.session.id);
        if (!res.ok) return setError({ message: res.error, retry: null, conflict: false });
        if (open) router.push(`/replay/${res.data.recordingId}?from=start`);
        else setConverted({ id: res.data.recordingId, created: res.data.created });
      }),
    [view.session.id, router],
  );
  const [auto, setAuto] = useState(false);

  const turn = view.session.turn;
  const beats = useMemo(() => view.messages.filter((m) => m.turn === turn && m.kind !== "system"), [view.messages, turn]);
  const [pos, setPos] = useState({ turn, index: 0, revealed: -1 });
  const index = pos.turn === turn ? Math.min(pos.index, Math.max(0, beats.length - 1)) : 0;
  const revealed = pos.turn === turn ? pos.revealed : -1;
  const shownBeat: StoryMessage | undefined = beats[index];
  // Voice choices made on this screen show at once (they're saved in the background).
  const [voiceChoice, setVoiceChoice] = useState<Record<number, string | null>>({});
  const beat: StoryMessage | undefined = useMemo(
    () => (shownBeat && shownBeat.seq in voiceChoice ? { ...shownBeat, voiceClipId: voiceChoice[shownBeat.seq] } : shownBeat),
    [shownBeat, voiceChoice],
  );
  // Skip jumps to the last line without speaking it.
  const [skippedTo, setSkippedTo] = useState<string | null>(null);
  const atEnd = !beats.length || (index >= beats.length - 1 && revealed >= index);
  const cps = settings.reduceMotion ? 0 : settings.textSpeed;

  // Nameplate colour and dialogue theme: the speaker's own, else the story's.
  const styleOf = useMemo(() => {
    const m = new Map(catalog.characters.map((c) => [c.id, { nameColor: c.nameColor, theme: c.display.theme ?? catalog.theme }]));
    return (id: string | null) => (id ? m.get(id) : undefined) ?? { nameColor: undefined, theme: catalog.theme };
  }, [catalog]);
  const look = !beat
    ? { nameColor: undefined, theme: catalog.theme }
    : beat.kind === "player"
      ? { nameColor: PLAYER_NAME_COLOR, theme: catalog.theme }
      : beat.kind === "dialogue" || beat.kind === "thought"
        ? styleOf(beat.speakerId)
        : { nameColor: undefined, theme: catalog.theme };
  const [picked, setPicked] = useState<{ turn: number; index: number } | null>(null);
  const pickedIndex = pending && picked?.turn === turn ? picked.index : null;
  const actionsRef = useRef<HTMLDivElement>(null);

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

  // Scene audio follows the location on screen, never the dialogue line.
  const sceneAudio = useMemo(() => {
    const here = resolveSceneAudio(catalog.audio, stage.locationId);
    return here.music.mode === "keep" && carriedMusic ? { ...here, music: carriedMusic } : here;
  }, [catalog.audio, stage.locationId, carriedMusic]);

  const reveal = useCallback(() => setPos({ turn, index, revealed: index }), [turn, index]);
  const advance = useCallback(() => {
    if (!beat) return;
    if (revealed < index) reveal();
    else if (index < beats.length - 1) setPos({ turn, index: index + 1, revealed: cps <= 0 ? index + 1 : -1 });
  }, [beat, revealed, index, beats.length, turn, cps, reveal]);

  const skip = useCallback(() => {
    if (!beats.length) return;
    getAudioEngine().stopVoice();
    setSkippedTo(`${turn}:${beats.length - 1}`);
    setPos({ turn, index: beats.length - 1, revealed: beats.length - 1 });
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
    // Let a character finish speaking before moving on.
    const wait = Math.max(settings.autoAdvanceDelayMs, getAudioEngine().voiceRemainingMs() + 300);
    const t = setTimeout(() => advanceRef.current(), wait);
    return () => clearTimeout(t);
  }, [auto, beat, revealed, index, beats.length, panel, settings.autoAdvanceDelayMs]);

  // When the choices appear below the scene, make sure they're on screen.
  const showActions = !pending && view.session.status === "active" && turn > 0 && atEnd;
  useEffect(() => {
    if (!showActions) return;
    actionsRef.current?.scrollIntoView({ block: "nearest", behavior: settings.reduceMotion ? "auto" : "smooth" });
  }, [showActions, settings.reduceMotion]);

  const location = view.locations.find((l) => l.id === view.session.locationId);
  const chapter = view.chapters.at(-1);
  // The chapter that this turn just closed, if any.
  const justClosed = chapter && chapter.startedTurn === turn + 1 ? view.chapters.at(-2) : undefined;
  const ended = view.session.status !== "active";

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5" data-testid="play-screen" data-turn={turn}>
      <header className="flex flex-wrap items-center gap-2">
        <Link href="/stories" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Stories
        </Link>
        <div className="min-w-0 flex-1 basis-[calc(100%-8rem)] sm:basis-0">
          <h1 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold text-ink">
            <span className="truncate">{view.session.title}</span>
            <Badge tone="accent" className="shrink-0 font-sans" data-testid="mode-indicator" title="Each turn is written by the AI storyteller. Scenes are recorded as you play.">
              <Sparkles className="mr-1 inline h-3 w-3" aria-hidden />
              AI playthrough
            </Badge>
          </h1>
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
          <ConfirmButton
            variant="secondary"
            icon={converting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            title="Convert this playthrough to a script?"
            body="This saves everything up to this point as a permanent replay in Stories → Completed playthroughs. Replays never use the AI, so you can watch this story again for free as often as you like. Your AI story carries on from here as normal."
            confirmLabel="Save as script"
            confirmVariant="primary"
            ariaLabel="Convert current playthrough to script"
            disabled={pending || converting || turn === 0}
            onConfirm={() => convert(false)}
          >
            <span className="hidden sm:inline">To script</span>
          </ConfirmButton>
          <AudioMenuButton />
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

      {/* The scene: background, sprites and (from sm up) the dialogue box over its lower part. */}
      <VnScene
        stage={stage}
        line={beat}
        lineKey={beat?.seq ?? -1}
        protagonistName={view.protagonistName}
        look={look}
        theme={catalog.theme}
        index={index}
        total={beats.length}
        revealed={revealed >= index}
        atEnd={atEnd}
        cps={cps}
        fontScale={settings.dialogueFontScale}
        motion={!settings.reduceMotion}
        resetKey={`${turn}:${index}`}
        emptyText={turn === 0 ? "The story hasn't begun yet." : "The scene is quiet."}
        onAdvance={advance}
        onReveal={reveal}
      />

      <SceneAudio audio={sceneAudio} sceneKey={stage.locationId} />
      <CharacterVoice line={beat} lineKey={beat ? `${view.session.id}:${beat.seq}` : "none"} voices={voices} silent={skippedTo === `${turn}:${index}`} />

      <div ref={actionsRef} className="mx-auto grid w-full gap-3 sm:w-[min(100%,calc((100dvh-9rem)*16/9))]" data-testid="below-scene">
      {beat && beat.speakerId && (
        <LineVoiceControl
          line={beat}
          clips={voices[beat.speakerId] ?? []}
          onAssign={async (clipId) => {
            const seq = beat.seq;
            const res = await assignStoryLineVoiceAction(view.session.id, seq, clipId);
            if (res.ok) setVoiceChoice((v) => ({ ...v, [seq]: clipId }));
            return res;
          }}
        />
      )}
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

      {converted && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm text-success" data-testid="converted-notice">
          <p className="flex-1">
            {converted.created ? "Saved as a script. You can replay it without AI any time." : "This story is already saved as a replay."}
          </p>
          <ButtonLink href={`/replay/${converted.id}?from=start`} size="sm" variant="secondary">
            Open replay
          </ButtonLink>
          <ButtonLink href="/stories#completed-playthroughs" size="sm" variant="secondary">
            Library
          </ButtonLink>
        </div>
      )}

      {pending && pickedIndex !== null && (
        <ChoiceList choices={view.session.pendingChoices} theme={catalog.theme} picked={pickedIndex} onChoice={() => undefined} fontScale={settings.dialogueFontScale} />
      )}
      {pending ? (
        <p className="flex items-center justify-center gap-2 py-4 text-sm text-ink-muted" role="status" data-testid="story-thinking">
          <Loader2 className="h-4 w-4 animate-spin" /> The story continues…
        </p>
      ) : ended && atEnd ? (
        <EndingCard view={view} onLookBack={() => setPanel("backlog")} onSaves={() => setPanel("saves")} onReplay={() => convert(true)} replaying={converting} />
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
          theme={catalog.theme}
          fontScale={settings.dialogueFontScale}
          draft={draft}
          setDraft={setDraft}
          onChoice={(i) => {
            setPicked({ turn, index: i });
            send({ type: "choice", index: i, expectedTurn: turn });
          }}
          onFree={(text) => send({ type: "free", text, expectedTurn: turn })}
          onContinue={() => send({ type: "continue", expectedTurn: turn })}
          />
        </>
      ) : (
        <p className="py-2 text-center text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
      )}
      </div>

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

function EndingCard({
  view,
  onLookBack,
  onSaves,
  onReplay,
  replaying,
}: {
  view: PlayView;
  onLookBack: () => void;
  onSaves: () => void;
  onReplay: () => void;
  replaying: boolean;
}) {
  const ending = view.session.ending;
  return (
    <div className="vn-panel rounded-2xl px-6 py-6 text-center" data-testid="ending-card" data-kind={ending?.kind ?? ""} role="status">
      <p className="text-xs uppercase tracking-[0.3em] text-accent">{ending ? ENDING_LABEL[ending.kind] : "The end"}</p>
      <p className="mt-1 font-display text-3xl font-semibold text-ink">{ending?.title ?? "This story has ended"}</p>
      {ending?.epilogue && <p className="mx-auto mt-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">{ending.epilogue}</p>}
      <p className="mt-4 text-xs text-ink-faint">
        This playthrough is saved in Stories → Completed playthroughs, so you can replay it as often as you like without using the AI.
      </p>
      <p className="mt-1 text-xs text-ink-faint">
        Every ending comes from the choices you made. To find another, branch from an earlier turn: this ending stays as it is.
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Button size="sm" icon={replaying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} onClick={onReplay} disabled={replaying} data-testid="replay-ending">
          Replay this story
        </Button>
        <Button size="sm" variant="secondary" icon={<History className="h-4 w-4" />} onClick={onLookBack}>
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
  theme,
  fontScale,
  draft,
  setDraft,
  onChoice,
  onFree,
  onContinue,
}: {
  choices: string[];
  theme: DialogueTheme | null;
  fontScale: number;
  draft: string;
  setDraft: (v: string) => void;
  onChoice: (i: number) => void;
  onFree: (text: string) => void;
  onContinue: () => void;
}) {
  const text = draft.trim();
  return (
    <div className="grid gap-3" data-testid="action-panel">
      {choices.length > 0 && <ChoiceList choices={choices} theme={theme} onChoice={onChoice} fontScale={fontScale} />}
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
            className="vn-panel block w-full resize-none rounded-2xl px-4 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </label>
        <Button type="submit" disabled={!text} icon={<Send className="h-4 w-4" />} aria-label="Send" className="mb-1" data-sfx="choice">
          Send
        </Button>
      </form>
      <div className="flex justify-between text-xs text-ink-faint">
        <span>{draft.length}/{MAX_FREE_TEXT}</span>
        <button type="button" onClick={onContinue} data-sfx="choice" className="underline-offset-2 hover:text-ink hover:underline">
          Stay quiet and let the scene continue
        </button>
      </div>
    </div>
  );
}
