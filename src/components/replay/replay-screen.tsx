"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, FastForward, Film, History, Pause, Play, RotateCcw } from "lucide-react";
import { VnScene } from "@/components/scene/vn-scene";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import type { UserSettings } from "@/lib/data/types";
import { resetReplayAction, saveReplayPositionAction } from "@/lib/replay/actions";
import { PLAYBACK_SPEEDS, frameAudio, stageForLine, type Recording, type ReplayPosition } from "@/lib/replay/format";
import { AudioMenuButton } from "@/components/audio/audio-menu-button";
import { SceneAudio } from "@/components/audio/scene-audio";
import { CharacterVoice, LineVoiceControl, type VoiceLibrary } from "@/components/audio/character-voice";
import { getAudioEngine } from "@/lib/audio/engine";
import { assignRecordingLineVoiceAction } from "@/lib/voice/actions";
import { buildPlaylist, findPosition, lineFor, nextSceneIndex } from "@/lib/replay/playlist";
import { ENDING_LABEL } from "@/lib/story/types";
import { cn } from "@/lib/utils/cn";
import { PLAYER_NAME_COLOR } from "@/lib/visuals/display";

/**
 * Replay Mode. Plays a saved recording of an old AI story in the same visual
 * novel scene as every other story, from saved lines only. Its only server
 * calls save the reading position (and a voice picked for a line); with
 * `readOnly` it makes none, for stories that have no complete recording to
 * save anything into.
 */
export function ReplayScreen({
  recording,
  problems,
  settings,
  fromStart,
  voices = {},
  readOnly = false,
}: {
  recording: Recording;
  problems: string[];
  settings: UserSettings;
  fromStart: boolean;
  /** The cast's voice clips. */
  voices?: VoiceLibrary;
  readOnly?: boolean;
}) {
  const frames = recording.frames;
  const items = useMemo(() => buildPlaylist(frames), [frames]);
  const [state, setState] = useState(() => {
    const p = !fromStart ? recording.position : null;
    const i = p ? findPosition(items, frames, p) : 0;
    return { i, revealed: p ? i : -1 };
  });
  const [speed, setSpeed] = useState<number>(() => recording.position?.speed ?? 1);
  const [auto, setAuto] = useState(false);
  const [backlog, setBacklog] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const moved = useRef(false);

  const last = items.length - 1;
  const item = items[state.i] ?? items[last];
  const shown = lineFor(items, frames, state.i);
  const frame = shown?.frame ?? frames[0];
  // Voice choices made on this screen show at once (saved into the recording in the background).
  const [voiceChoice, setVoiceChoice] = useState<Record<string, string | null>>({});
  const lineId = `${frame.turn}:${shown?.lineIndex ?? 0}`;
  const shownLine = shown?.line;
  const line = useMemo(() => (shownLine && lineId in voiceChoice ? { ...shownLine, voiceClipId: voiceChoice[lineId] } : shownLine), [shownLine, lineId, voiceChoice]);
  const revealed = item.type !== "line" || state.revealed >= state.i;
  const atEnd = state.i >= last;
  const cps = settings.reduceMotion ? 0 : Math.round(settings.textSpeed * speed);
  const stage = useMemo(() => stageForLine(frame, line), [frame, line]);
  const header = recording.header;

  const styleOf = useMemo(() => new Map(header.cast.map((c) => [c.characterId, { nameColor: c.nameColor as string | undefined, theme: c.theme ?? header.theme }])), [header]);
  const look =
    line?.kind === "player"
      ? { nameColor: PLAYER_NAME_COLOR, theme: header.theme }
      : (line?.kind === "dialogue" || line?.kind === "thought") && line.speakerId
        ? (styleOf.get(line.speakerId) ?? { nameColor: undefined, theme: header.theme })
        : { nameColor: undefined, theme: header.theme };

  const go = useCallback(
    (i: number) => {
      moved.current = true;
      const j = Math.max(0, Math.min(last, i));
      setState({ i: j, revealed: items[j]?.type !== "line" || cps <= 0 ? j : -1 });
    },
    [last, items, cps],
  );
  const reveal = useCallback(() => setState((s) => ({ ...s, revealed: s.i })), []);
  const advance = useCallback(() => {
    if (!revealed) reveal();
    else if (state.i < last) go(state.i + 1);
  }, [revealed, reveal, state.i, last, go]);

  // Space / Enter / → advance, unless a control or dialog has focus.
  const advanceRef = useRef(advance);
  useEffect(() => {
    advanceRef.current = advance;
  }, [advance]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, button, a, dialog") || t.isContentEditable)) return;
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        advanceRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto-play: moves on by itself once a line is fully shown; stops at the end.
  useEffect(() => {
    if (!auto || !revealed || atEnd || backlog) return;
    // Let a character finish speaking before moving on.
    const wait = Math.max((settings.autoAdvanceDelayMs * (item.type === "chapter" ? 1.5 : 1)) / speed, getAudioEngine().voiceRemainingMs() + 300);
    const t = setTimeout(() => advanceRef.current(), wait);
    return () => clearTimeout(t);
  }, [auto, revealed, atEnd, backlog, item.type, speed, settings.autoAdvanceDelayMs, state.i]);

  // Remember where the replay is (after the player has moved), so Continue comes back here.
  const position: ReplayPosition = useMemo(
    () => ({
      turn: frame.turn,
      line: shown?.lineIndex ?? 0,
      finished: atEnd,
      speed,
      auto: false,
      scene: {
        locationName: stage.locationName,
        backgroundId: stage.background.id,
        expressions: Object.fromEntries(stage.characters.map((c) => [c.characterId, c.image?.expression ?? null])),
      },
      savedAt: "",
    }),
    [frame.turn, shown?.lineIndex, atEnd, speed, stage],
  );
  useEffect(() => {
    if (readOnly || !moved.current) return;
    const t = setTimeout(async () => {
      const res = await saveReplayPositionAction(recording.id, position);
      setSaveError(res.ok ? null : "Your place in this replay couldn't be saved.");
    }, 700);
    return () => clearTimeout(t);
  }, [position, recording.id, readOnly]);

  const sceneNo = frames.indexOf(frame) + 1;
  // The music and environmental sounds that were recorded with this scene.
  const sceneAudio = useMemo(() => frameAudio(frames, sceneNo - 1), [frames, sceneNo]);
  const ending = recording.ending;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5" data-testid="replay-screen" data-item={state.i} data-items={items.length}>
      <header className="flex flex-wrap items-center gap-2">
        <Link href="/stories#completed-playthroughs" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Library
        </Link>
        <div className="min-w-0 flex-1 basis-[calc(100%-8rem)] sm:basis-0">
          <h1 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold text-ink">
            <span className="truncate">{recording.title}</span>
            <Badge tone="violet" className="shrink-0 font-sans" data-testid="mode-indicator" title="A saved story, shown exactly as it was played.">
              <Film className="mr-1 inline h-3 w-3" aria-hidden />
              Replay
            </Badge>
          </h1>
          <p className="text-xs text-ink-faint" data-testid="replay-status">
            {frame.chapter && `Chapter ${frame.chapter.index} · `}Scene {sceneNo} of {frames.length}
            {stage.locationName && ` · ${stage.locationName}`}
            {saveError && <span className="ml-2 text-danger">{saveError}</span>}
          </p>
        </div>
        <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto" data-testid="replay-toolbar">
          <Button
            variant={auto ? "primary" : "secondary"}
            size="sm"
            icon={auto ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            onClick={() => setAuto((a) => !a)}
            aria-pressed={auto}
            aria-label={auto ? "Pause" : "Auto-play"}
            disabled={atEnd}
          >
            <span className="hidden sm:inline">{auto ? "Pause" : "Auto"}</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<FastForward className="h-4 w-4" />} onClick={() => go(nextSceneIndex(items, state.i))} disabled={atEnd} aria-label="Skip to the next scene">
            <span className="hidden sm:inline">Skip</span>
          </Button>
          <label className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-ink-muted">
            <span>Speed</span>
            <select
              value={speed}
              onChange={(e) => {
                moved.current = true;
                setSpeed(Number(e.target.value));
              }}
              className="bg-transparent text-ink focus:outline-none"
              aria-label="Playback speed"
            >
              {PLAYBACK_SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}×
                </option>
              ))}
            </select>
          </label>
          <AudioMenuButton />
          <Button variant="secondary" size="sm" icon={<History className="h-4 w-4" />} onClick={() => setBacklog(true)} aria-label="Backlog">
            <span className="hidden sm:inline">Backlog</span>
          </Button>
          <ConfirmButton
            variant="secondary"
            icon={<RotateCcw className="h-4 w-4" />}
            title="Restart from the beginning?"
            body="The replay goes back to the first line. The recording itself doesn't change."
            confirmLabel="Restart"
            confirmVariant="primary"
            ariaLabel="Restart from beginning"
            onConfirm={async () => {
              setAuto(false);
              moved.current = false;
              setState({ i: 0, revealed: -1 });
              if (!readOnly) await resetReplayAction(recording.id);
            }}
          >
            <span className="hidden sm:inline">Restart</span>
          </ConfirmButton>
        </div>
      </header>

      {problems.length > 0 && (
        <div role="alert" className="flex gap-3 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm text-ink" data-testid="replay-problems">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
          <ul className="grid gap-1">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
            <li className="text-xs text-ink-faint">Only what was saved is shown.</li>
          </ul>
        </div>
      )}

      <VnScene
        stage={stage}
        line={line}
        lineKey={`${frame.turn}:${shown?.lineIndex ?? 0}:${state.i}`}
        protagonistName={header.protagonistName}
        look={look}
        theme={header.theme}
        index={state.i}
        total={items.length - 1}
        revealed={revealed}
        atEnd={atEnd}
        cps={cps}
        fontScale={settings.dialogueFontScale}
        motion={!settings.reduceMotion}
        resetKey={`${frame.turn}:${state.i}`}
        emptyText="The scene is quiet."
        onAdvance={advance}
        onReveal={reveal}
      />

      <SceneAudio audio={sceneAudio} sceneKey={stage.locationId ?? `scene-${sceneNo}`} />
      <CharacterVoice line={item.type === "line" ? line : undefined} lineKey={`${recording.id}:${lineId}:${item.type}`} voices={voices} />

      <div className="mx-auto grid w-full gap-3 sm:w-[min(100%,calc((100dvh-9rem)*16/9))]" data-testid="below-scene">
        {!readOnly && item.type === "line" && line?.speakerId && (
          <LineVoiceControl
            line={line}
            clips={voices[line.speakerId] ?? []}
            onAssign={async (clipId) => {
              const key = lineId;
              const res = await assignRecordingLineVoiceAction(recording.id, frame.turn, shown?.lineIndex ?? 0, clipId);
              if (res.ok) setVoiceChoice((v) => ({ ...v, [key]: clipId }));
              return res;
            }}
          />
        )}
        {item.type === "chapter" && frame.changes.chapterEnd ? (
          <div className="vn-panel rounded-2xl px-6 py-5 text-center" data-testid="chapter-card" role="status">
            <p className="text-xs uppercase tracking-[0.3em] text-accent">Chapter {frame.chapter?.index ?? ""} complete</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink">{frame.changes.chapterEnd.title}</p>
            {frame.changes.chapterEnd.summary && <p className="mx-auto mt-2 max-w-2xl text-sm text-ink-muted">{frame.changes.chapterEnd.summary}</p>}
            <p className="mt-3 text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
          </div>
        ) : atEnd ? (
          <div className="vn-panel rounded-2xl px-6 py-6 text-center" data-testid="replay-end" data-kind={ending?.kind ?? ""} role="status">
            <p className="text-xs uppercase tracking-[0.3em] text-accent">{ending ? ENDING_LABEL[ending.kind] : "End of the recording"}</p>
            <p className="mt-1 font-display text-3xl font-semibold text-ink">{ending?.title ?? `Saved at scene ${frames.at(-1)?.turn ?? ""}`}</p>
            {ending?.epilogue && <p className="mx-auto mt-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">{ending.epilogue}</p>}
            {!ending && <p className="mx-auto mt-2 max-w-2xl text-sm text-ink-muted">This is where the story stopped.</p>}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button
                size="sm"
                icon={<RotateCcw className="h-4 w-4" />}
                onClick={async () => {
                  moved.current = false;
                  setState({ i: 0, revealed: -1 });
                  if (!readOnly) await resetReplayAction(recording.id);
                }}
              >
                Replay again
              </Button>
              <ButtonLink href="/stories#completed-playthroughs" variant="secondary" size="sm">
                Back to the library
              </ButtonLink>
            </div>
          </div>
        ) : (
          <p className="py-2 text-center text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
        )}
      </div>

      <Modal open={backlog} onClose={() => setBacklog(false)} title="Backlog">
        <ol className="grid gap-3 p-5" data-testid="backlog">
          {frames
            .filter((f) => f.turn <= frame.turn)
            .map((f) => (
              <li key={f.turn} className="grid gap-2">
                {f.lines
                  .filter((_, l) => f.turn < frame.turn || l <= (shown?.lineIndex ?? 0))
                  .map((m, l) => (
                    <p key={l} className={cn("text-sm", m.kind === "player" && "rounded-lg bg-accent-soft px-3 py-2")}>
                      {m.kind === "narration" ? (
                        <span className="italic text-ink-muted">{m.content}</span>
                      ) : m.kind === "system" ? (
                        <span className="text-xs uppercase tracking-widest text-ink-faint">{m.content}</span>
                      ) : (
                        <>
                          <span className="font-semibold text-ink">{m.kind === "player" ? header.protagonistName : m.speakerName}</span>
                          <span className="text-ink-muted">{m.kind === "thought" ? " (thinking): " : ": "}</span>
                          <span className="text-ink">{m.content}</span>
                        </>
                      )}
                    </p>
                  ))}
              </li>
            ))}
        </ol>
      </Modal>
    </div>
  );
}
