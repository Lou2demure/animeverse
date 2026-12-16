"use client";

import { useId } from "react";
import { cn } from "@/lib/utils/cn";
import {
  POSITION_PRESETS,
  SCALE_RANGE,
  X_RANGE,
  Y_RANGE,
  describeX,
  describeY,
  presetFor,
  DIALOGUE_THEMES,
  NAME_COLOR_SWATCHES,
  type DialogueTheme,
} from "@/lib/visuals/display";

export type PlacementPatch = { scale?: number; x?: number | null; y?: number };

/**
 * Scale, horizontal and vertical sliders plus Left / Center / Right presets.
 * Presets only move the horizontal slider, which can still be fine-tuned.
 * With `allowAuto`, x can be null: the story places the character in a free
 * slot (useful when several characters share the stage).
 */
export function SpritePlacementControls({
  scale,
  x,
  y,
  autoX = 50,
  allowAuto = false,
  onChange,
  inherited,
}: {
  scale: number;
  x: number | null;
  y: number;
  /** Where an automatic x currently lands (shown on the slider). */
  autoX?: number;
  allowAuto?: boolean;
  onChange: (patch: PlacementPatch) => void;
  /** Fields that currently come from somewhere else (scene overrides show "default"). */
  inherited?: { scale?: boolean; x?: boolean; y?: boolean };
}) {
  const id = useId();
  const preset = presetFor(x);
  return (
    <div className="space-y-5" data-testid="sprite-controls">
      <Slider
        id={`${id}-scale`}
        label="Portrait scale"
        value={scale}
        min={SCALE_RANGE.min}
        max={SCALE_RANGE.max}
        step={1}
        display={`${Math.round(scale)}%`}
        hint="How big the character appears. 100% fills most of the scene's height."
        inherited={inherited?.scale}
        onChange={(v) => onChange({ scale: v })}
      />

      <div>
        <p className="mb-2 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Position</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Position presets">
          {allowAuto && (
            <PresetButton active={x === null} onClick={() => onChange({ x: null })} title="The story places them so several characters don't overlap">
              Auto
            </PresetButton>
          )}
          {POSITION_PRESETS.map((p) => (
            <PresetButton key={p.id} active={preset === p.id} onClick={() => onChange({ x: p.x })}>
              {p.label}
            </PresetButton>
          ))}
        </div>
      </div>

      <Slider
        id={`${id}-x`}
        label="Horizontal position"
        value={x ?? autoX}
        min={X_RANGE.min}
        max={X_RANGE.max}
        step={0.5}
        display={x === null ? "Auto · story decides" : describeX(x)}
        hint="Left edge to right edge. Near the edges, part of the character can sit off-screen."
        inherited={inherited?.x}
        onChange={(v) => onChange({ x: v })}
      />

      <Slider
        id={`${id}-y`}
        label="Vertical position"
        value={y}
        min={Y_RANGE.min}
        max={Y_RANGE.max}
        step={0.5}
        display={describeY(y)}
        hint="Slide right to sink the character below the bottom edge (a waist-up look); left to raise them."
        inherited={inherited?.y}
        minLabel="Higher"
        maxLabel="Lower"
        onChange={(v) => onChange({ y: v })}
      />
    </div>
  );
}

function Slider({
  id,
  label,
  value,
  min,
  max,
  step,
  display,
  hint,
  inherited,
  minLabel,
  maxLabel,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  hint?: string;
  inherited?: boolean;
  minLabel?: string;
  maxLabel?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {inherited && <span className="ml-2 rounded-full bg-line px-2 py-0.5 text-[10px] font-normal uppercase tracking-wider text-ink-faint">default</span>}
        </label>
        <output htmlFor={id} className="shrink-0 text-sm tabular-nums text-accent" data-testid={`${label.toLowerCase().replace(/\s+/g, "-")}-value`}>
          {display}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-[var(--accent)]"
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {(minLabel || maxLabel) && (
        <div className="mt-0.5 flex justify-between text-[11px] text-ink-faint" aria-hidden>
          <span>{minLabel}</span>
          <span>{maxLabel}</span>
        </div>
      )}
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-faint">
          {hint}
        </p>
      )}
    </div>
  );
}

function PresetButton({ active, children, ...rest }: React.ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "rounded-full border px-3.5 py-1.5 text-sm transition",
        active ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-muted hover:border-accent hover:text-ink",
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Nameplate colour: swatches, a colour picker, or automatic. */
export function NameColorPicker({ value, autoColor, onChange }: { value: string | null; autoColor: string; onChange: (v: string | null) => void }) {
  const id = useId();
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-ink">Nameplate colour</p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Nameplate colour">
        <button
          type="button"
          aria-pressed={value === null}
          onClick={() => onChange(null)}
          className={cn("rounded-full border px-3 py-1 text-xs transition", value === null ? "border-accent text-ink" : "border-line text-ink-muted hover:text-ink")}
        >
          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: autoColor }} />
          Auto
        </button>
        {NAME_COLOR_SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Colour ${c}`}
            aria-pressed={value?.toLowerCase() === c}
            onClick={() => onChange(c)}
            className={cn("h-7 w-7 rounded-full border-2 transition hover:scale-110", value?.toLowerCase() === c ? "border-ink" : "border-transparent")}
            style={{ background: c }}
          />
        ))}
        <label htmlFor={id} className="flex items-center gap-1.5 text-xs text-ink-muted">
          <input
            id={id}
            type="color"
            value={value ?? autoColor}
            onChange={(e) => onChange(e.target.value)}
            className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent"
          />
          Custom
        </label>
      </div>
    </div>
  );
}

/** Dialogue box theme picker; `inheritLabel` adds a "use the default" option. */
export function ThemePicker({
  value,
  onChange,
  inheritLabel,
  label = "Dialogue box theme",
}: {
  value: DialogueTheme | null;
  onChange: (v: DialogueTheme | null) => void;
  inheritLabel?: string;
  label?: string;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-ink">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {inheritLabel && (
          <button
            type="button"
            aria-pressed={value === null}
            onClick={() => onChange(null)}
            className={cn("rounded-xl border px-3 py-2 text-xs transition", value === null ? "border-accent text-ink" : "border-line text-ink-muted hover:text-ink")}
          >
            {inheritLabel}
          </button>
        )}
        {DIALOGUE_THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={value === t.id}
            onClick={() => onChange(t.id)}
            title={t.hint}
            className={cn(
              "vn-theme vn-glass rounded-xl px-3 py-2 text-xs font-medium transition hover:-translate-y-0.5",
              value === t.id && "ring-2 ring-accent ring-offset-2 ring-offset-bg",
            )}
            data-vn-theme={t.id}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}
