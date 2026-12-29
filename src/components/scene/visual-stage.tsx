"use client";

import { useEffect, useState } from "react";
import { AssetImage } from "@/components/ui/asset-image";
import { PictureLayer } from "./picture-layer";
import { StageSprite } from "./sprite";
import { cn } from "@/lib/utils/cn";
import type { ResolvedStage } from "@/lib/visuals/resolve";
import { SceneBackdrop } from "./scene-backdrop";

/**
 * Renders a resolved stage: uploaded background, character sprites in their
 * places, illustrations placed on the scene, and an optional full-screen illustration. Anything that fails to
 * load degrades to the procedural backdrop or a name plate; never a broken
 * image.
 */
export function VisualStage({
  stage,
  className,
  children,
  speakingId,
  motion = true,
}: {
  stage: ResolvedStage;
  className?: string;
  children?: React.ReactNode;
  /** When set, other characters are dimmed slightly. */
  speakingId?: string | null;
  /** Transitions (cross-fades, characters entering and leaving, location titles). */
  motion?: boolean;
}) {
  const [illustrationDismissed, setDismissed] = useState<string | null>(null);
  // Forget a dismissed illustration once it is gone, so showing it again later works.
  if (!stage.illustration && illustrationDismissed) setDismissed(null);
  const showIllustration = stage.illustration && illustrationDismissed !== stage.illustration.id;

  // Background cross-fade: keep the previous scenery under the new one.
  const bgSrc = stage.background.src;
  const [bg, setBg] = useState<{ cur: string | null; prev: string | null }>({ cur: bgSrc, prev: null });
  if (bg.cur !== bgSrc) setBg({ cur: bgSrc, prev: motion ? bg.cur : null });
  useEffect(() => {
    if (!bg.prev) return;
    const t = setTimeout(() => setBg((b) => ({ ...b, prev: null })), 900);
    return () => clearTimeout(t);
  }, [bg.prev]);

  // Characters who just left fade out where they stood.
  const ids = stage.characters.map((c) => c.characterId).join(",");
  const [shown, setShown] = useState<{ ids: string; chars: ResolvedStage["characters"] }>({ ids, chars: stage.characters });
  const [leaving, setLeaving] = useState<ResolvedStage["characters"]>([]);
  if (shown.ids !== ids) {
    const gone = shown.chars.filter((c) => !stage.characters.some((n) => n.characterId === c.characterId));
    setShown({ ids, chars: stage.characters });
    if (motion && gone.length) setLeaving(gone);
  } else if (shown.chars !== stage.characters) {
    setShown({ ids, chars: stage.characters });
  }
  useEffect(() => {
    if (!leaving.length) return;
    const t = setTimeout(() => setLeaving([]), 500);
    return () => clearTimeout(t);
  }, [leaving]);

  // A title card when the scene moves somewhere new (not on first load).
  const [loc, setLoc] = useState<{ id: string | null; card: { name: string; n: number } | null }>({ id: stage.locationId, card: null });
  if (loc.id !== stage.locationId) {
    setLoc({ id: stage.locationId, card: motion && stage.locationName ? { name: stage.locationName, n: (loc.card?.n ?? 0) + 1 } : null });
  }

  return (
    <div className={cn("relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black [container-type:inline-size]", className)} data-testid="visual-stage">
      <SceneBackdrop preset="twilight" petals={6} />
      {bg.prev && (
        <AssetImage key={`prev-${bg.prev}`} src={bg.prev} alt="" loading="eager" className="absolute inset-0 h-full w-full" fallback={<span />} />
      )}
      {stage.background.src && (
        <AssetImage
          key={stage.background.src}
          src={stage.background.src}
          alt={stage.background.name ?? "Background"}
          loading="eager"
          className={cn("absolute inset-0 h-full w-full", motion && "animate-[fade-in_0.8s_ease]")}
          fallback={<span />}
        />
      )}
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/40 to-transparent" />

      {/* Its own stacking context, so any number of layers stays below the controls and full-screen art. */}
      <div className="pointer-events-none absolute inset-0 isolate z-[1]">
      <PictureLayer pictures={stage.pictures ?? []} motion={motion} />

      {leaving.map((c) => (
        <StageSprite
          key={`leaving-${c.characterId}`}
          leaving
          name={c.name}
          src={c.image?.src}
          hasAlpha={c.image?.hasAlpha}
          placement={c.placement}
        />
      ))}

      {stage.characters.map((c) => (
        <StageSprite
          key={c.characterId}
          name={c.name}
          src={c.image?.src}
          hasAlpha={c.image?.hasAlpha}
          placement={c.placement}
          layer={c.layer}
          enter={motion}
          front={speakingId === c.characterId}
          dimmed={!!speakingId && speakingId !== c.characterId}
          data-testid="stage-character"
          data-character={c.name}
          data-match={c.match}
          data-speaking={speakingId === c.characterId || undefined}
        />
      ))}

      </div>

      {loc.card && (
        <div
          key={loc.card.n}
          data-motion
          data-testid="location-title"
          className="pointer-events-none absolute left-4 top-4 rounded-lg bg-black/55 px-4 py-1.5 font-display text-sm tracking-[0.2em] text-white opacity-0 backdrop-blur animate-[title-card_2.8s_ease_forwards] sm:text-base"
        >
          {loc.card.name}
        </div>
      )}

      {showIllustration && (
        <button
          type="button"
          className="absolute inset-0 z-[6] bg-black/90"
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
