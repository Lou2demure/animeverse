"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, Eye, FastForward, History, Pause, PencilLine, Play, RotateCcw } from "lucide-react";
import { AudioMenuButton } from "@/components/audio/audio-menu-button";
import { CharacterVoice, type VoiceLibrary } from "@/components/audio/character-voice";
import { BlockAudio, BlockAudioControl } from "@/components/audio/dialogue-audio";
import { SceneAudio } from "@/components/audio/scene-audio";
import { VnScene } from "@/components/scene/vn-scene";
import { Button, ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { getAudioEngine } from "@/lib/audio/engine";
import type { UserSettings } from "@/lib/data/types";
import type { CompiledScript } from "@/lib/scripts/compile";
import type { ScriptPosition } from "@/lib/scripts/format";
import { cn } from "@/lib/utils/cn";

const PRELOAD_LINES = 4;

/**
 * Plays a compiled script in the visual novel scene: one line at a time, in
 * the order it was written, scene after scene. Used by the play page and,
 * full screen over the editor, by the live preview, so a preview is exactly
 * what readers see. Everything it needs is already loaded: it never calls an
 * AI and never writes the script.
 */
export function ScriptPlayer({
  title,
  compiled,
  sceneNames,
  playerName,
  settings,
  voices,
  startIndex = 0,
  preview,
  editHref,
  onPosition,
}: {
  title: string;
  compiled: CompiledScript;
  sceneNames: string[];
  playerName: string;
  settings: UserSettings;
  voices: VoiceLibrary;
  startIndex?: number;
  /** Set for the editor's preview: how to get back, with the block that was on screen. */
  preview?: { onExit: (blockId: string | null) => void };
  editHref?: string;
  onPosition?: (position: ScriptPosition) => void;
}) {
  const lines = compiled.lines;
  // The index one past the last line is the end card.
  // `visit` counts every move, so a block's audio plays again only when the reader comes back to it.
  const [state, setState] = useState(() => ({ i: Math.min(startIndex, lines.length), revealed: false, run: 0, visit: 0 }));
  const [auto, setAuto] = useState(false);
  const [backlog, setBacklog] = useState(false);
  const atEnd = state.i >= lines.length;
  const cur = lines[Math.min(state.i, lines.length - 1)];
  const cps = settings.reduceMotion ? 0 : settings.textSpeed;
  const revealed = atEnd || state.revealed || cps <= 0;

  const go = useCallback(
    (i: number) =>
      setState((s) => {
        const next = Math.max(0, Math.min(lines.length, i));
        return next === s.i ? s : { ...s, i: next, revealed: false, visit: s.visit + 1 };
      }),
    [lines.length],
  );
  const reveal = useCallback(() => setState((s) => ({ ...s, revealed: true })), []);
  const restart = useCallback(() => setState((s) => ({ i: 0, revealed: false, run: s.run + 1, visit: s.visit + 1 })), []);
  const back = useCallback(() => go(Math.min(state.i, lines.length) - 1), [go, state.i, lines.length]);
  const advance = useCallback(() => {
    if (!revealed) reveal();
    else if (!atEnd) go(state.i + 1);
  }, [revealed, reveal, atEnd, go, state.i]);
  const skipScene = () => {
    const j = lines.findIndex((l, k) => k > state.i && l.sceneIndex > (cur?.sceneIndex ?? 0));
    go(j < 0 ? lines.length : j);
  };

  // Space / Enter / → advance, unless a control or dialog has focus. Escape leaves the preview.
  const latest = useRef({ advance, back, exit: () => {} });
  useEffect(() => {
    latest.current = { advance, back, exit: () => preview?.onExit(cur?.blockId ?? null) };
  }, [advance, back, preview, cur]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && t.closest("dialog")) return;
      if (e.key === "Escape") return latest.current.exit();
      if (t && (t.closest("input, textarea, select, button, a") || t.isContentEditable)) return;
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        latest.current.advance();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        latest.current.back();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto-play: moves on once a line is fully shown and its voice or recording has finished.
  useEffect(() => {
    if (!auto || !revealed || atEnd || backlog) return;
    const engine = getAudioEngine();
    const t = setTimeout(() => latest.current.advance(), Math.max(settings.autoAdvanceDelayMs, engine.voiceRemainingMs() + 300, engine.lineRemainingMs() + 300));
    return () => clearTimeout(t);
  }, [auto, revealed, atEnd, backlog, settings.autoAdvanceDelayMs, state.i]);

  // Fetch the next lines' artwork early, so backgrounds and expressions change without a gap.
  useEffect(() => {
    const srcs = new Set<string>();
    for (const l of lines.slice(state.i + 1, state.i + 1 + PRELOAD_LINES)) {
      for (const src of [l.stage.background.src, l.stage.illustration?.src, ...(l.stage.pictures ?? []).map((p) => p.src), ...l.stage.characters.map((c) => c.image?.src)]) if (src) srcs.add(src);
    }
    for (const src of srcs) new Image().src = src;
    // Only the next couple of blocks' audio is fetched ahead; the rest loads as the reader gets there.
    const sounds = lines.slice(state.i + 1, state.i + 3).flatMap((l) => (l.blockAudio ? [l.blockAudio.src] : []));
    getAudioEngine().preloadLines(sounds);
  }, [lines, state.i]);

  // Remember the place, once the reader has moved.
  const start = useRef(state.i);
  const report = useRef(onPosition);
  useEffect(() => {
    report.current = onPosition;
  });
  const blockId = cur?.blockId;
  useEffect(() => {
    if (!blockId || (state.i === start.current && state.run === 0)) return;
    const t = setTimeout(() => report.current?.({ blockId, finished: atEnd }), 600);
    return () => clearTimeout(t);
  }, [blockId, atEnd, state.i, state.run]);

  const sceneName = cur ? sceneNames[cur.sceneIndex] || `Scene ${cur.sceneIndex + 1}` : "";
  const status = useMemo(() => {
    if (!cur) return "";
    return `${sceneNames.length > 1 ? `Scene ${cur.sceneIndex + 1} of ${sceneNames.length} · ` : ""}${sceneName}`;
  }, [cur, sceneNames, sceneName]);

  return (
    <div
      className="mx-auto flex min-h-dvh w-full max-w-[1600px] flex-col gap-3 px-3 py-3 sm:px-6 sm:py-5"
      data-testid="script-player"
      data-mode={preview ? "preview" : "play"}
      data-line={state.i}
      data-lines={lines.length}
      data-block={cur?.blockId}
    >
      <header className="flex flex-wrap items-center gap-2">
        {preview ? (
          <Button variant="secondary" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => preview.onExit(cur?.blockId ?? null)}>
            Back to editor
          </Button>
        ) : (
          <Link href="/stories" className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
            <ArrowLeft className="h-4 w-4" /> Stories
          </Link>
        )}
        <div className="min-w-0 flex-1 basis-[calc(100%-9.5rem)] sm:basis-0">
          <h1 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold text-ink">
            <span className="truncate">{title}</span>
            {preview && (
              <Badge tone="violet" className="shrink-0 font-sans" data-testid="preview-badge">
                <Eye className="h-3 w-3" aria-hidden /> Preview
              </Badge>
            )}
          </h1>
          <p className="truncate text-xs text-ink-faint" data-testid="play-status">
            {status}
          </p>
        </div>
        <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto" data-testid="play-toolbar">
          <Button
            variant={auto ? "primary" : "secondary"}
            size="sm"
            icon={auto ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            onClick={() => setAuto((a) => !a)}
            aria-pressed={auto}
            aria-label={auto ? "Pause auto-play" : "Auto-play"}
            disabled={atEnd}
          >
            <span className="hidden sm:inline">{auto ? "Pause" : "Auto"}</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<ChevronLeft className="h-4 w-4" />} onClick={back} disabled={state.i === 0} aria-label="Previous line">
            <span className="hidden sm:inline">Back</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<FastForward className="h-4 w-4" />} onClick={skipScene} disabled={atEnd} aria-label="Skip to the next scene">
            <span className="hidden sm:inline">Skip</span>
          </Button>
          <AudioMenuButton />
          <Button variant="secondary" size="sm" icon={<History className="h-4 w-4" />} onClick={() => setBacklog(true)} disabled={!cur} aria-label="Backlog">
            <span className="hidden sm:inline">Backlog</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={restart} disabled={state.i === 0} aria-label="Restart from the beginning">
            <span className="hidden sm:inline">Restart</span>
          </Button>
          {editHref && (
            <ButtonLink href={editHref} variant="secondary" size="sm" icon={<PencilLine className="h-4 w-4" />} aria-label="Edit this story">
              <span className="hidden sm:inline">Edit</span>
            </ButtonLink>
          )}
        </div>
      </header>

      {cur ? (
        <>
          <VnScene
            stage={cur.stage}
            line={cur.line}
            lineKey={`${state.run}:${cur.blockId}`}
            protagonistName={playerName}
            look={cur.look}
            theme={cur.look.theme}
            index={Math.min(state.i, lines.length - 1)}
            total={lines.length}
            revealed={revealed}
            atEnd={atEnd}
            cps={cps}
            fontScale={settings.dialogueFontScale}
            motion={!settings.reduceMotion}
            resetKey={cur.blockId}
            emptyText="The scene is quiet."
            onAdvance={advance}
            onReveal={reveal}
          />
          <SceneAudio audio={cur.audio} sceneKey={cur.audioKey} />
          {/* A block's own recording or clip replaces the automatic character voice. */}
          <CharacterVoice line={cur.line} lineKey={`${state.run}:${state.visit}:${cur.blockId}`} voices={voices} silent={!!cur.blockAudio} />
          <BlockAudio audio={cur.blockAudio} lineKey={`${state.run}:${state.visit}:${cur.blockId}`} />
          <div className="mx-auto grid w-full gap-3 sm:w-[min(100%,calc((100dvh-9rem)*16/9))]" data-testid="below-scene">
            {atEnd ? (
              <div className="vn-panel rounded-2xl px-6 py-6 text-center" data-testid="story-end" role="status">
                <p className="text-xs uppercase tracking-[0.3em] text-accent">The end</p>
                <p className="mt-1 font-display text-3xl font-semibold text-ink">{title}</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={restart}>
                    Play again
                  </Button>
                  {preview ? (
                    <Button size="sm" variant="secondary" onClick={() => preview.onExit(cur.blockId)}>
                      Back to editor
                    </Button>
                  ) : (
                    <ButtonLink href="/stories" size="sm" variant="secondary">
                      Your stories
                    </ButtonLink>
                  )}
                </div>
              </div>
            ) : (
              <>
                {cur.blockAudio && <BlockAudioControl audio={cur.blockAudio} lineKey={`${state.run}:${state.visit}:${cur.blockId}`} />}
                <p className="py-2 text-center text-xs text-ink-faint">Click or tap the scene to continue</p>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="vn-panel mx-auto mt-10 grid max-w-md gap-3 rounded-2xl px-6 py-8 text-center" data-testid="story-empty">
          <p className="font-display text-xl font-semibold text-ink">Nothing to play yet</p>
          <p className="text-sm text-ink-muted">Write a line of dialogue or narration and it will show up here.</p>
          {preview ? (
            <Button size="sm" onClick={() => preview.onExit(null)}>
              Back to editor
            </Button>
          ) : (
            editHref && (
              <ButtonLink href={editHref} size="sm">
                Open the editor
              </ButtonLink>
            )
          )}
        </div>
      )}

      <Modal open={backlog} onClose={() => setBacklog(false)} title="Backlog">
        <ol className="grid gap-3 p-5" data-testid="backlog">
          {lines.slice(0, Math.min(state.i, lines.length - 1) + 1).map((l, k, all) => (
            <li key={l.blockId} className="grid gap-2">
              {(k === 0 || all[k - 1].sceneIndex !== l.sceneIndex) && (
                <p className="text-xs uppercase tracking-widest text-ink-faint">{sceneNames[l.sceneIndex] || `Scene ${l.sceneIndex + 1}`}</p>
              )}
              <p className={cn("whitespace-pre-line text-sm", l.line.kind === "player" && "rounded-lg bg-accent-soft px-3 py-2")}>
                {l.line.kind === "narration" ? (
                  <span className="italic text-ink-muted">{l.line.content}</span>
                ) : (
                  <>
                    {l.line.speakerName && <span className="font-semibold text-ink">{l.line.speakerName}: </span>}
                    <span className="text-ink">{l.line.content}</span>
                  </>
                )}
              </p>
            </li>
          ))}
        </ol>
      </Modal>
    </div>
  );
}
