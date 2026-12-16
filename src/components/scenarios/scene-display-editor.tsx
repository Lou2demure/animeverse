"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { SpritePlacementControls, type PlacementPatch } from "@/components/scene/sprite-controls";
import { StageFrame, type FrameSprite } from "@/components/scene/stage-frame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { isEmptyOverride, placeSprite, type DialogueTheme, type DisplayOverride, type LocationDisplay } from "@/lib/visuals/display";
import { DEFAULT_LAYOUT, MAX_ON_STAGE, POSITION_X, pickCharacterImage } from "@/lib/visuals/resolve";

/**
 * Scene-specific sprite placement for one location. Each character keeps
 * their own defaults (set in the character editor); anything changed here
 * applies only when the story is at this location.
 */
export function SceneDisplayEditor({
  locationName,
  value,
  onChange,
  characters,
  background,
  theme,
}: {
  locationName: string;
  value: LocationDisplay;
  onChange: (next: LocationDisplay) => void;
  characters: VisualCatalog["characters"];
  background: string | null;
  theme: DialogueTheme | null;
}) {
  const [selectedId, setSelectedId] = useState(characters[0]?.id ?? "");
  const [showOthers, setShowOthers] = useState(true);
  const selected = characters.find((c) => c.id === selectedId) ?? characters[0];
  if (!selected) return <p className="text-sm text-ink-faint">Add characters to the cast to position them here.</p>;

  // Where the story would put everyone if they were all present.
  const shown = characters.slice(0, MAX_ON_STAGE);
  const layout = DEFAULT_LAYOUT[shown.length] ?? [];
  const slotX = (id: string) => {
    const i = shown.findIndex((c) => c.id === id);
    return POSITION_X[layout[i] ?? "center"] ?? 50;
  };
  const sprite = (c: VisualCatalog["characters"][number], ghost: boolean): FrameSprite => {
    const img = pickCharacterImage(c.images, { expression: null, pose: null, outfit: null }).image;
    return { key: c.id, name: c.name, src: img?.src ?? null, hasAlpha: img?.hasAlpha, placement: placeSprite(c.display, value[c.id], slotX(c.id)), ghost };
  };
  const sprites = [
    ...(showOthers ? shown.filter((c) => c.id !== selected.id).map((c) => sprite(c, true)) : []),
    sprite(selected, false),
  ];

  const ov: DisplayOverride = value[selected.id] ?? {};
  const base = selected.display;
  const setOverride = (patch: PlacementPatch) => {
    const next: DisplayOverride = { ...ov };
    if (patch.scale !== undefined) next.scale = patch.scale;
    if (patch.y !== undefined) next.y = patch.y;
    if (patch.x !== undefined) {
      if (patch.x === null) delete next.x;
      else next.x = patch.x;
    }
    const all = { ...value };
    if (isEmptyOverride(next)) delete all[selected.id];
    else all[selected.id] = next;
    onChange(all);
  };
  const reset = () => {
    const all = { ...value };
    delete all[selected.id];
    onChange(all);
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]" data-testid="scene-display">
      <div className="min-w-0 space-y-2">
        <StageFrame background={background} sprites={sprites} speaker={selected.name} nameColor={selected.nameColor} theme={selected.display.theme ?? theme} />
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} className="accent-[var(--accent)]" />
          Show the rest of the cast (faded)
        </label>
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Character to position">
          {characters.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={c.id === selected.id}
              onClick={() => setSelectedId(c.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-sm transition",
                c.id === selected.id ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:text-ink",
              )}
            >
              {c.name}
              {!isEmptyOverride(value[c.id]) && <span className="ml-1 text-accent" aria-label="has scene settings">•</span>}
            </button>
          ))}
        </div>
        <p className="text-xs text-ink-faint">
          {isEmptyOverride(ov)
            ? `${selected.name} uses their default display settings in ${locationName || "this location"}.`
            : `${selected.name} has custom settings in ${locationName || "this location"}.`}
        </p>
        <SpritePlacementControls
          scale={ov.scale ?? base.scale}
          x={ov.x ?? base.x}
          y={ov.y ?? base.y}
          autoX={slotX(selected.id)}
          allowAuto={ov.x !== undefined && base.x === null}
          inherited={{ scale: ov.scale === undefined, x: ov.x === undefined, y: ov.y === undefined }}
          onChange={setOverride}
        />
        <Button variant="ghost" size="sm" icon={<RotateCcw className="h-4 w-4" />} onClick={reset} disabled={isEmptyOverride(ov)}>
          Use {selected.name}&rsquo;s defaults here
        </Button>
      </div>
    </div>
  );
}
