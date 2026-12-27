"use client";

import { AssetImage } from "@/components/ui/asset-image";
import { cn } from "@/lib/utils/cn";
import type { DialogueTheme, SpritePlacement } from "@/lib/visuals/display";
import type { StagePicture } from "@/lib/visuals/resolve";
import { DialogueBox } from "./dialogue-box";
import { PictureLayer } from "./picture-layer";
import { SceneBackdrop } from "./scene-backdrop";
import { StageSprite } from "./sprite";

export type FrameSprite = {
  key: string;
  name: string;
  src: string | null;
  hasAlpha?: boolean;
  placement: SpritePlacement;
  /** Drawn faded: shows where other characters stand. */
  ghost?: boolean;
  /** Drawn above the others (the speaker). Left out: everyone who isn't a ghost. */
  front?: boolean;
};

/**
 * A still of the visual novel scene for editor previews: the same 16:9
 * stage, sprite renderer and dialogue box (same size and place) as the game
 * screen, so what you see here is what the story shows.
 */
export function StageFrame({
  background,
  sprites,
  speaker,
  line = "This is how the dialogue box will sit over the scene.",
  nameColor,
  theme,
  showDialogue = true,
  kind,
  illustration,
  pictures = [],
  still = false,
  className,
}: {
  background: string | null;
  sprites: FrameSprite[];
  speaker?: string;
  line?: string;
  nameColor?: string;
  theme?: DialogueTheme | null;
  showDialogue?: boolean;
  kind?: "dialogue" | "narration";
  /** A full-screen illustration over the scene. */
  illustration?: string | null;
  /** Illustrations placed on the scene. */
  pictures?: StagePicture[];
  /** Sprites jump instead of gliding (while they are being dragged). */
  still?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("relative w-full [container-type:inline-size]", className)} data-testid="stage-frame">
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black">
        <SceneBackdrop preset="twilight" petals={0} />
        {background && <AssetImage src={background} alt="" loading="eager" className="absolute inset-0 h-full w-full" fallback={<span />} />}
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/40 to-transparent" />
        <PictureLayer pictures={pictures} behind />
        {sprites.map((s) => (
          <StageSprite
            key={s.key}
            name={s.name}
            src={s.src}
            hasAlpha={s.hasAlpha}
            placement={s.placement}
            front={s.front ?? !s.ghost}
            still={still}
            className={s.ghost ? "opacity-40 grayscale-[0.4]" : undefined}
            data-testid={s.ghost ? "frame-ghost" : "frame-sprite"}
            data-x={Math.round(s.placement.x)}
            data-y={Math.round(s.placement.y)}
          />
        ))}
        <PictureLayer pictures={pictures} />
        {illustration && (
          <div className="absolute inset-0 z-[6] bg-black/90">
            <AssetImage src={illustration} alt="" fit="contain" loading="eager" className="h-full w-full" fallback={<span />} />
          </div>
        )}
      </div>
      {showDialogue && (
        <div
          className="pointer-events-none absolute inset-x-[2.5%] bottom-[3%] z-10"
          style={{ fontSize: "clamp(7px, 1.7cqw, 24px)" }}
          aria-hidden
        >
          <DialogueBox kind={kind} speaker={speaker} nameColor={nameColor} theme={theme} showCaret={false}>
            {line}
          </DialogueBox>
        </div>
      )}
    </div>
  );
}
