"use client";

import { useEffect, useRef } from "react";
import { AlertTriangle, Loader2, Mic, Play, RotateCcw } from "lucide-react";
import { getAudioEngine, type DialogueSound } from "@/lib/audio/engine";
import type { DialogueAudio } from "@/lib/audio/schemas";
import type { BlockAudioKind } from "@/lib/scripts/format";
import { useAudio } from "./use-audio";

export type BlockSound = DialogueAudio & { kind: BlockAudioKind };

const toSound = (a: BlockSound): DialogueSound => ({ id: a.id, src: a.src, kind: a.kind, durationMs: a.durationMs });

/**
 * Plays the audio a creator attached to the text block on screen. Give it a
 * key for this visit of the block (stable across re-renders): the engine
 * plays each key once, so re-rendering never restarts it and coming back to
 * the block on purpose (a new key) plays it again. Renders nothing.
 */
export function BlockAudio({ audio, lineKey, silent = false }: { audio: BlockSound | null; lineKey: string; silent?: boolean }) {
  const latest = useRef({ audio, silent });
  useEffect(() => {
    latest.current = { audio, silent };
  });
  useEffect(() => {
    const { audio: a, silent: quiet } = latest.current;
    getAudioEngine().playLine(lineKey, a ? toSound(a) : null, { silent: quiet });
  }, [lineKey]);
  useEffect(() => () => getAudioEngine().resetLine(), []);
  return null;
}

/**
 * Under the scene, for a block with audio: what is attached, a button to
 * hear it (again), and what to do when the browser held the sound back or
 * the file couldn't load. Never blocks reading.
 */
export function BlockAudioControl({ audio, lineKey }: { audio: BlockSound; lineKey: string }) {
  const { settings, line } = useAudio();
  const mine = line && line.key === lineKey && line.id === audio.id ? line.state : null;
  const off = settings.muted || !settings.dialogueEnabled || settings.dialogue <= 0;
  const label = audio.kind === "recording" ? "Recording" : "Voice clip";

  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-ink-muted" data-testid="block-audio" data-state={off ? "off" : (mine ?? "idle")} data-kind={audio.kind}>
      <Mic className="h-3.5 w-3.5 text-accent" aria-hidden />
      <span>{label}</span>
      {mine === "loading" && (
        <span className="inline-flex items-center gap-1" role="status">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading…
        </span>
      )}
      {mine === "blocked" && <span role="status">Your browser held the sound back. Press play to hear this line.</span>}
      {mine === "failed" && (
        <span className="inline-flex items-center gap-1 text-gold" role="status">
          <AlertTriangle className="h-3 w-3" aria-hidden /> This line&rsquo;s audio couldn&rsquo;t be played.
        </span>
      )}
      {off ? (
        <span>Dialogue audio is off in your sound settings.</span>
      ) : (
        <button
          type="button"
          onClick={() => getAudioEngine().replayLine()}
          className={
            mine === "blocked"
              ? "inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 font-medium text-accent-ink hover:brightness-110"
              : "inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 hover:border-line-strong hover:text-ink"
          }
          aria-label={mine === "playing" || mine === "ended" ? "Play this line's audio again" : "Play this line's audio"}
          data-sfx="none"
        >
          {mine === "playing" || mine === "ended" ? <RotateCcw className="h-3 w-3" aria-hidden /> : <Play className="h-3 w-3" aria-hidden />}
          {mine === "playing" || mine === "ended" ? "Play again" : "Play"}
        </button>
      )}
    </div>
  );
}
