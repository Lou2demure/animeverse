"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { NameColorPicker, SpritePlacementControls, ThemePicker } from "@/components/scene/sprite-controls";
import { StageFrame } from "@/components/scene/stage-frame";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { assetKeyLabel, type CharacterImage } from "@/lib/data/schemas";
import {
  DEFAULT_CHARACTER_DISPLAY,
  autoNameColor,
  placeSprite,
  type CharacterDisplay,
} from "@/lib/visuals/display";
import { assetUrl } from "@/lib/visuals/urls";

export type PreviewBackground = { id: string; name: string; src: string };

/**
 * Character Display Settings: how this character appears in every story
 * (unless a scene overrides it). A live preview uses the character's real
 * art on one of the user's backgrounds, with the dialogue box in place.
 */
export function CharacterDisplayEditor({
  name,
  value,
  onChange,
  images,
  backgrounds,
}: {
  name: string;
  value: CharacterDisplay;
  onChange: (next: CharacterDisplay) => void;
  images: CharacterImage[];
  backgrounds: PreviewBackground[];
}) {
  const art = images.filter((i) => i.category !== "reference_sheet");
  const firstArt = art.find((i) => i.isPrimary) ?? art.find((i) => i.category === "main") ?? art[0];
  const [imageId, setImageId] = useState<string>(firstArt?.id ?? "");
  const [bgId, setBgId] = useState<string>(backgrounds[0]?.id ?? "");
  const [showBox, setShowBox] = useState(true);
  const image = art.find((i) => i.id === imageId) ?? firstArt;
  const bg = backgrounds.find((b) => b.id === bgId) ?? null;
  const placement = placeSprite(value, undefined, 50);
  const set = (patch: Partial<CharacterDisplay>) => onChange({ ...value, ...patch });

  return (
    <Panel className="p-6 sm:p-8" data-testid="display-settings">
      <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">Visual novel</p>
      <h2 className="font-display text-2xl font-semibold">Character display settings</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">
        How {name.trim() || "this character"} appears in your stories: size, position, nameplate colour and dialogue box. These are the defaults for every
        scene; a scenario can override the position for a particular location. Changes are saved with the character.
      </p>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          <StageFrame
            background={bg?.src ?? null}
            sprites={[{ key: "me", name: name || "Character", src: image ? assetUrl("character-images", image.storagePath) : null, hasAlpha: image?.hasAlpha, placement }]}
            speaker={name || "Character"}
            nameColor={value.nameColor ?? autoNameColor(0)}
            theme={value.theme}
            showDialogue={showBox}
            line={`This is how ${name.trim() || "they"} will look in the story.`}
          />
          <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
            <Field label="Preview art" htmlFor="preview-art">
              <Select id="preview-art" value={image?.id ?? ""} onChange={(e) => setImageId(e.target.value)} disabled={!art.length}>
                {!art.length && <option value="">No art uploaded yet</option>}
                {art.map((i) => (
                  <option key={i.id} value={i.id}>
                    {labelFor(i)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Preview background" htmlFor="preview-bg">
              <Select id="preview-bg" value={bg?.id ?? ""} onChange={(e) => setBgId(e.target.value)}>
                <option value="">Built-in night sky</option>
                {backgrounds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-sm text-ink-muted sm:col-span-2">
              <input type="checkbox" checked={showBox} onChange={(e) => setShowBox(e.target.checked)} className="accent-[var(--accent)]" />
              Dialogue box
            </label>
          </div>
          {!art.length && <p className="text-sm text-ink-faint">Upload art in the Artwork tab to see {name.trim() || "them"} here.</p>}
        </div>

        <div className="space-y-6">
          <SpritePlacementControls scale={value.scale} x={value.x} y={value.y} allowAuto onChange={(p) => set(p)} />
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw className="h-4 w-4" />}
            onClick={() => set({ scale: DEFAULT_CHARACTER_DISPLAY.scale, x: DEFAULT_CHARACTER_DISPLAY.x, y: DEFAULT_CHARACTER_DISPLAY.y })}
          >
            Reset size and position
          </Button>
        </div>
      </div>

      <div className="mt-8 grid gap-6 border-t border-line pt-6 md:grid-cols-2">
        <NameColorPicker value={value.nameColor} autoColor={autoNameColor(0)} onChange={(c) => set({ nameColor: c })} />
        <ThemePicker value={value.theme} onChange={(t) => set({ theme: t })} inheritLabel="Story default" />
      </div>
    </Panel>
  );
}

function labelFor(i: CharacterImage) {
  const parts = [i.category === "main" ? "Main portrait" : assetKeyLabel(i.category)];
  if (i.expression) parts.push(assetKeyLabel(i.expression));
  if (i.pose) parts.push(assetKeyLabel(i.pose));
  if (i.outfit) parts.push(assetKeyLabel(i.outfit));
  return parts.join(" · ");
}
