"use client";

import { useEffect, useState } from "react";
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
    <div className={cn("relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black", className)} data-testid="visual-stage">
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
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/50 to-transparent" />

      {leaving.map((c) => (
        <div
          key={`leaving-${c.characterId}`}
          aria-hidden
          data-motion
          className="pointer-events-none absolute bottom-0 flex h-[88%] w-[34%] -translate-x-1/2 items-end justify-center opacity-0 animate-[sprite-out_0.45s_ease]"
          style={{ left: `${POSITION_X[c.position]}%` }}
        >
          {c.image ? (
            <AssetImage src={c.image.src} alt="" fit="contain" className="h-full w-full object-bottom" fallback={<NamePlate name={c.name} />} />
          ) : (
            <NamePlate name={c.name} />
          )}
        </div>
      ))}

      {stage.characters.map((c) => (
        <div
          key={c.characterId}
          data-motion
          className={cn(
            "absolute bottom-0 flex h-[88%] w-[34%] -translate-x-1/2 items-end justify-center transition-[left,filter] duration-500",
            motion && "animate-[sprite-in_0.45s_ease]",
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
