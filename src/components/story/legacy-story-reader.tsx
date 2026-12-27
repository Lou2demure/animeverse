"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, FastForward, History, Pause, Play, RotateCcw } from "lucide-react";
import { VnScene } from "@/components/scene/vn-scene";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import type { UserSettings } from "@/lib/data/types";
import { AudioMenuButton } from "@/components/audio/audio-menu-button";
import { SceneAudio } from "@/components/audio/scene-audio";
import { frameAudio, stageForLine, type LegacyStory } from "@/lib/story/legacy-format";
import { buildPlaylist, lineFor, nextSceneIndex } from "@/lib/story/legacy-playlist";
import { ENDING_LABEL } from "@/lib/story/types";
import { cn } from "@/lib/utils/cn";
import { PLAYER_NAME_COLOR } from "@/lib/visuals/display";

/**
 * Reads an old AI story from start to finish, in the same visual novel scene
 * as every other story. Read-only: it makes no server calls and saves nothing.
 */
export function LegacyStoryReader({ story, settings }: { story: LegacyStory; settings: UserSettings }) {
  const { frames, header, ending } = story;
  const items = useMemo(() => buildPlaylist(frames), [frames]);
  const [state, setState] = useState({ i: 0, revealed: -1 });
  const [auto, setAuto] = useState(false);
  const [backlog, setBacklog] = useState(false);

  const last = items.length - 1;
  const item = items[state.i] ?? items[last];
  const shown = lineFor(items, frames, state.i);
  const frame = shown?.frame ?? frames[0];
  const line = shown?.line;
  const revealed = item.type !== "line" || state.revealed >= state.i;
  const atEnd = state.i >= last;
  const cps = settings.reduceMotion ? 0 : settings.textSpeed;
  const stage = useMemo(() => stageForLine(frame, line), [frame, line]);

  const styleOf = useMemo(() => new Map(header.cast.map((c) => [c.characterId, { nameColor: c.nameColor as string | undefined, theme: c.theme ?? header.theme }])), [header]);
  const look =
    line?.kind === "player"
      ? { nameColor: PLAYER_NAME_COLOR, theme: header.theme }
      : (line?.kind === "dialogue" || line?.kind === "thought") && line.speakerId
        ? (styleOf.get(line.speakerId) ?? { nameColor: undefined, theme: header.theme })
        : { nameColor: undefined, theme: header.theme };

  const go = useCallback(
    (i: number) => {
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
    const wait = settings.autoAdvanceDelayMs * (item.type === "chapter" ? 1.5 : 1);
    const t = setTimeout(() => advanceRef.current(), wait);
    return () => clearTimeout(t);
  }, [auto, revealed, atEnd, backlog, item.type, settings.autoAdvanceDelayMs, state.i]);

  const sceneNo = frames.indexOf(frame) + 1;
  // This scene's music and environmental sounds.
  const sceneAudio = useMemo(() => frameAudio(frames, sceneNo - 1), [frames, sceneNo]);
  const restart = () => {
    setAuto(false);
    setState({ i: 0, revealed: -1 });
  };

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5" data-testid="legacy-reader" data-item={state.i} data-items={items.length}>
      <header className="flex flex-wrap items-center gap-2">
        <Link href="/stories" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Library
        </Link>
        <div className="min-w-0 flex-1 basis-[calc(100%-8rem)] sm:basis-0">
          <h1 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold text-ink">
            <span className="truncate">{story.title}</span>
            <Badge tone="violet" className="shrink-0 font-sans" data-testid="mode-indicator" title="From before the script editor. Read-only.">
              <BookOpen className="mr-1 inline h-3 w-3" aria-hidden />
              Earlier story
            </Badge>
          </h1>
          <p className="text-xs text-ink-faint" data-testid="legacy-status">
            {frame.chapter && `Chapter ${frame.chapter.index} · `}Scene {sceneNo} of {frames.length}
            {stage.locationName && ` · ${stage.locationName}`}
          </p>
        </div>
        <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto" data-testid="legacy-toolbar">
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
          <AudioMenuButton />
          <Button variant="secondary" size="sm" icon={<History className="h-4 w-4" />} onClick={() => setBacklog(true)} aria-label="Backlog">
            <span className="hidden sm:inline">Backlog</span>
          </Button>
          <ConfirmButton
            variant="secondary"
            icon={<RotateCcw className="h-4 w-4" />}
            title="Restart from the beginning?"
            body="The story goes back to its first line."
            confirmLabel="Restart"
            confirmVariant="primary"
            ariaLabel="Restart from beginning"
            onConfirm={restart}
          >
            <span className="hidden sm:inline">Restart</span>
          </ConfirmButton>
        </div>
      </header>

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

      <div className="mx-auto grid w-full gap-3 sm:w-[min(100%,calc((100dvh-9rem)*16/9))]" data-testid="below-scene">
        {item.type === "chapter" && frame.chapterEnd ? (
          <div className="vn-panel rounded-2xl px-6 py-5 text-center" data-testid="chapter-card" role="status">
            <p className="text-xs uppercase tracking-[0.3em] text-accent">Chapter {frame.chapter?.index ?? ""} complete</p>
            <p className="mt-1 font-display text-2xl font-semibold text-ink">{frame.chapterEnd.title}</p>
            {frame.chapterEnd.summary && <p className="mx-auto mt-2 max-w-2xl text-sm text-ink-muted">{frame.chapterEnd.summary}</p>}
            <p className="mt-3 text-xs text-ink-faint">Click the dialogue or press Space to continue</p>
          </div>
        ) : atEnd ? (
          <div className="vn-panel rounded-2xl px-6 py-6 text-center" data-testid="legacy-end" data-kind={ending?.kind ?? ""} role="status">
            <p className="text-xs uppercase tracking-[0.3em] text-accent">{ending ? ENDING_LABEL[ending.kind] : "The end"}</p>
            <p className="mt-1 font-display text-3xl font-semibold text-ink">{ending?.title ?? story.title}</p>
            {ending?.epilogue && <p className="mx-auto mt-3 max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">{ending.epilogue}</p>}
            {!ending && <p className="mx-auto mt-2 max-w-2xl text-sm text-ink-muted">This is where the story stopped.</p>}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={restart}>
                Read again
              </Button>
              <ButtonLink href="/stories" variant="secondary" size="sm">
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
