"use client";

import { useEffect, useState } from "react";
import { DialogueBox } from "@/components/scene/dialogue-box";
import { VisualStage } from "@/components/scene/visual-stage";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { cn } from "@/lib/utils/cn";
import type { DialogueTheme } from "@/lib/visuals/display";
import type { ResolvedStage } from "@/lib/visuals/resolve";

/** One line on screen. Same shape as a saved story message and a recorded line. */
export type SceneLine = {
  kind: "narration" | "dialogue" | "player" | "system" | "thought";
  speakerId: string | null;
  speakerName: string | null;
  content: string;
};

/**
 * The visual novel scene: the stage (background, sprites, illustration) with
 * the dialogue box over its lower part, typewriter text and click-to-advance.
 * Shared by the story player, the script editor's preview and the reader
 * for earlier stories, so they all look exactly the same.
 */
export function VnScene({
  stage,
  line,
  lineKey,
  protagonistName,
  look,
  theme,
  index,
  total,
  revealed,
  atEnd,
  cps,
  fontScale,
  motion,
  resetKey,
  emptyText,
  onAdvance,
  onReveal,
}: {
  stage: ResolvedStage;
  line: SceneLine | undefined;
  /** Changes for every new line (restarts the typewriter). */
  lineKey: string | number;
  protagonistName: string;
  look: { nameColor: string | undefined; theme: DialogueTheme | null };
  theme: DialogueTheme | null;
  index: number;
  total: number;
  revealed: boolean;
  atEnd: boolean;
  cps: number;
  fontScale: number;
  motion: boolean;
  resetKey: string;
  emptyText: string;
  onAdvance: () => void;
  onReveal: () => void;
}) {
  return (
    <div className="relative mx-auto w-full [container-type:inline-size] sm:w-[min(100%,calc((100dvh-9rem)*16/9))]" data-testid="vn-scene">
      <ErrorBoundary
        label="stage"
        resetKey={resetKey}
        fallback={
          <div className="grid aspect-video w-full place-items-center rounded-2xl bg-gradient-to-br from-violet/40 to-accent/30 text-sm text-white/80" data-testid="stage-fallback">
            The stage couldn&rsquo;t be drawn. The story continues below.
          </div>
        }
      >
        <VisualStage stage={stage} speakingId={line?.kind === "dialogue" ? line.speakerId : null} motion={motion}>
          <button type="button" aria-label="Next line" className="absolute inset-0 z-[5] cursor-pointer" onClick={onAdvance} disabled={!line || atEnd} tabIndex={-1} />
        </VisualStage>
      </ErrorBoundary>

      <div
        className="relative z-10 -mt-4 px-1 sm:absolute sm:inset-x-[2.5%] sm:bottom-[3%] sm:mt-0 sm:px-0"
        style={{ fontSize: `calc(clamp(15px, 1.7cqw, 24px) * ${fontScale})` }}
      >
        {line ? (
          <div role="button" tabIndex={0} onClick={onAdvance} className="cursor-pointer select-none" aria-label="Dialogue. Click to continue." data-testid="dialogue">
            <DialogueBox
              speaker={line.kind === "player" ? protagonistName : (line.speakerName ?? undefined)}
              nameColor={look.nameColor}
              theme={look.theme}
              kind={line.kind === "narration" || line.kind === "system" ? "narration" : line.kind === "thought" ? "thought" : "dialogue"}
              showCaret={!atEnd}
            >
              <Typewriter key={lineKey} text={line.content} cps={cps} full={revealed} onDone={onReveal} />
              <span className="sr-only">{line.content}</span>
              <span className="absolute bottom-[1.05em] right-[3.6em] text-[0.55em] tracking-[0.25em]" style={{ color: "var(--vn-muted)" }} aria-hidden>
                {index + 1} / {total}
              </span>
            </DialogueBox>
          </div>
        ) : (
          <DialogueBox kind="narration" theme={theme} showCaret={false}>
            {emptyText}
          </DialogueBox>
        )}
      </div>
    </div>
  );
}

/** Reveals text at `cps` characters per second; `full` shows it all at once. */
export function Typewriter({ text, cps, full, onDone }: { text: string; cps: number; full: boolean; onDone: () => void }) {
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
    <span aria-hidden data-testid="dialogue-text" data-text={text} data-done={done || undefined} className={cn("whitespace-pre-line", !done && "after:ml-0.5 after:content-['▍']")}>
      {done ? text : text.slice(0, n)}
    </span>
  );
}
