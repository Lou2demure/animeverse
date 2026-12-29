"use client";

import { AssetImage } from "@/components/ui/asset-image";
import { cn } from "@/lib/utils/cn";
import type { SpritePlacement } from "@/lib/visuals/display";

/**
 * One character sprite on a 16:9 stage. Placement is in stage percentages
 * (see lib/visuals/display.ts), so the same settings look the same in the
 * player, the editor previews and on every screen size.
 *
 * The image keeps its own aspect ratio: its height comes from the scale and
 * its width follows, so art is never stretched or squeezed into a box.
 * Transparent PNG/WebP sprites stay transparent; opaque art gets soft top
 * corners so it doesn't read as a pasted rectangle.
 */
export function StageSprite({
  name,
  src,
  hasAlpha = true,
  placement,
  dimmed = false,
  front = false,
  layer,
  enter = false,
  leaving = false,
  still = false,
  className,
  ...data
}: {
  name: string;
  src: string | null | undefined;
  hasAlpha?: boolean;
  placement: SpritePlacement;
  /** Someone else is speaking. */
  dimmed?: boolean;
  /** Draw above the other sprites (the speaker). */
  front?: boolean;
  /** The exact layer, when the scene has an order; wins over `front`. */
  layer?: number;
  /** Play the entrance animation. */
  enter?: boolean;
  /** Fading out where they stood. */
  leaving?: boolean;
  /** No gliding: follows the pointer while it is dragged in the editor. */
  still?: boolean;
  className?: string;
} & { [k: `data-${string}`]: string | boolean | undefined }) {
  return (
    <div
      aria-hidden={leaving || undefined}
      data-motion
      className={cn(
        "pointer-events-none absolute flex w-max -translate-x-1/2 items-end justify-center",
        !still && "transition-[left,bottom,height,filter] duration-500 ease-out",
        front ? "z-[4]" : "z-[2]",
        enter && "animate-[sprite-in_0.45s_ease]",
        leaving && "opacity-0 animate-[sprite-out_0.45s_ease]",
        dimmed && "brightness-[0.72] saturate-[0.85]",
        className,
      )}
      style={{ left: `${placement.x}%`, bottom: `${-placement.y}%`, height: `${placement.heightPct}%`, zIndex: layer }}
      data-scale={placement.scale}
      {...data}
    >
      {src ? (
        <AssetImage
          key={src}
          src={src}
          alt={leaving ? "" : name}
          fit="contain"
          loading="eager"
          className={cn(
            "h-full w-auto max-w-none select-none object-bottom drop-shadow-[0_10px_28px_rgba(0,0,0,0.45)]",
            !hasAlpha && "rounded-t-[2rem] [mask-image:linear-gradient(to_bottom,black_80%,transparent)]",
          )}
          fallback={<SpritePlaceholder name={name} />}
        />
      ) : (
        <SpritePlaceholder name={name} />
      )}
    </div>
  );
}

/** Shown when a character has no art (or it failed to load). */
export function SpritePlaceholder({ name }: { name: string }) {
  return (
    <div className="mb-[30%] flex aspect-[3/5] h-[55%] flex-col items-center justify-center rounded-[2rem] border border-white/25 bg-black/45 px-4 text-center backdrop-blur">
      <span className="font-display text-4xl text-white/85">{name.slice(0, 1)}</span>
      <p className="mt-1 text-xs text-white/75">{name}</p>
    </div>
  );
}
