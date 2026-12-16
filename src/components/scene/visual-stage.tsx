"use client";

import { useState } from "react";
import { AssetImage } from "@/components/ui/asset-image";
import { cn } from "@/lib/utils/cn";
import { POSITION_X, type ResolvedStage } from "@/lib/visuals/resolve";
import { SceneBackdrop } from "./scene-backdrop";

/**
 * Renders a resolved stage: uploaded background, character sprites in their
 * slots, and an optional full-screen illustration. Anything that fails to
 * load degrades to the procedural backdrop or a name plate; never a broken
 * image.
 */
export function VisualStage({
  stage,
  className,
  children,
  speakingId,
}: {
  stage: ResolvedStage;
  className?: string;
  children?: React.ReactNode;
  /** When set, other characters are dimmed slightly. */
  speakingId?: string | null;
}) {
  const [illustrationDismissed, setDismissed] = useState<string | null>(null);
  const showIllustration = stage.illustration && illustrationDismissed !== stage.illustration.id;

  return (
    <div className={cn("relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black", className)} data-testid="visual-stage">
      <SceneBackdrop preset="twilight" petals={6} />
      {stage.background.src && (
        <AssetImage
          key={stage.background.src}
          src={stage.background.src}
          alt={stage.background.name ?? "Background"}
          loading="eager"
          className="absolute inset-0 h-full w-full animate-[fade-in_0.6s_ease]"
          fallback={<span />}
        />
      )}
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/50 to-transparent" />

      {stage.characters.map((c) => (
        <div
          key={c.characterId}
          className={cn(
            "absolute bottom-0 flex h-[88%] w-[34%] -translate-x-1/2 items-end justify-center transition-[left,filter] duration-500",
            speakingId && speakingId !== c.characterId && "brightness-[0.72]",
          )}
          style={{ left: `${POSITION_X[c.position]}%` }}
          data-testid="stage-character"
          data-character={c.name}
          data-match={c.match}
          data-speaking={speakingId === c.characterId || undefined}
        >
          {c.image ? (
            <AssetImage
              key={c.image.src}
              src={c.image.src}
              alt={c.name}
              fit="contain"
              loading="eager"
              className={cn("h-full w-full object-bottom drop-shadow-[0_8px_24px_rgba(0,0,0,0.45)]", !c.image.hasAlpha && "rounded-t-2xl")}
              fallback={<NamePlate name={c.name} />}
            />
          ) : (
            <NamePlate name={c.name} />
          )}
        </div>
      ))}

      {showIllustration && (
        <button
          type="button"
          className="absolute inset-0 z-10 bg-black/90"
          onClick={() => setDismissed(stage.illustration!.id)}
          aria-label={`Illustration: ${stage.illustration!.name}. Click to continue.`}
        >
          <AssetImage src={stage.illustration!.src} alt={stage.illustration!.name} fit="contain" loading="eager" className="h-full w-full" fallback={<span />} />
        </button>
      )}
      {children}
    </div>
  );
}

function NamePlate({ name }: { name: string }) {
  return (
    <div className="mb-[18%] rounded-2xl border border-white/20 bg-black/50 px-4 py-6 text-center backdrop-blur">
      <span className="font-display text-3xl text-white/80">{name.slice(0, 1)}</span>
      <p className="mt-1 text-xs text-white/70">{name}</p>
    </div>
  );
}
