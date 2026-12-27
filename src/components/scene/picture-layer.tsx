"use client";

import { AssetImage } from "@/components/ui/asset-image";
import { cn } from "@/lib/utils/cn";
import type { StagePicture } from "@/lib/visuals/resolve";

/**
 * The illustrations placed on a scene, either those in front of the
 * characters or those behind them. Positions and heights are in % of the
 * stage, so they look the same on every screen; the width follows from the
 * artwork, so it is never distorted unless it was stretched on purpose.
 */
export function PictureLayer({ pictures, behind = false, motion = false }: { pictures: StagePicture[]; behind?: boolean; motion?: boolean }) {
  return pictures
    .filter((p) => p.behind === behind)
    .map((p) => (
      <div
        key={`${p.id}:${p.src}`}
        data-motion
        data-testid="stage-picture"
        data-picture={p.name}
        className={cn("pointer-events-none absolute w-max -translate-x-1/2 -translate-y-1/2", behind ? "z-[1]" : "z-[4]", motion && "animate-[fade-in_0.45s_ease]")}
        style={{ left: `${p.x}%`, top: `${p.y}%`, height: `${p.height}%`, ...(p.ratio ? { aspectRatio: p.ratio, width: "auto" } : {}) }}
      >
        <AssetImage
          src={p.src}
          alt={p.name}
          loading="eager"
          fit={p.ratio ? "fill" : "contain"}
          className={cn("h-full max-w-none select-none", p.ratio ? "w-full" : "w-auto")}
          fallback={<span />}
        />
      </div>
    ));
}
