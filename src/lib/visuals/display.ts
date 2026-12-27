import { z } from "zod";

/**
 * How a character's sprite sits on the visual novel stage, and how their
 * dialogue box looks. Pure module, safe on server and client.
 *
 * Stage units: every number is a percentage of the stage, which always keeps
 * a 16:9 shape, so a character looks the same on every screen size.
 *  - scale: sprite height = SPRITE_BASE_HEIGHT × scale / 100 (% of stage height)
 *  - x: horizontal centre of the sprite (% of stage width); null = the story
 *    picks a slot (left / centre / right) as characters come and go
 *  - y: how far the sprite is pushed down (% of stage height); positive
 *    values sink the character below the bottom edge, negative lift them up
 *
 * Everything has a default, so characters and stories saved before these
 * settings existed keep working without changes.
 */

export const SPRITE_BASE_HEIGHT = 80;
export const SCALE_RANGE = { min: 50, max: 200, default: 125 } as const;
export const X_RANGE = { min: 0, max: 100 } as const;
export const Y_RANGE = { min: -40, max: 60, default: 0 } as const;

export const POSITION_PRESETS = [
  { id: "left", label: "Left", x: 27 },
  { id: "center", label: "Center", x: 50 },
  { id: "right", label: "Right", x: 73 },
] as const;

// ---------------------------------------------------------------------------
// Dialogue box themes
// ---------------------------------------------------------------------------
export const DIALOGUE_THEMES = [
  { id: "sakura", label: "Sakura", hint: "Soft pink lace" },
  { id: "lavender", label: "Lavender", hint: "Pale violet" },
  { id: "sky", label: "Sky", hint: "Light blue" },
  { id: "mint", label: "Mint", hint: "Fresh green" },
  { id: "peach", label: "Peach", hint: "Warm cream" },
  { id: "midnight", label: "Midnight", hint: "Dark and starry" },
] as const;
export type DialogueTheme = (typeof DIALOGUE_THEMES)[number]["id"];
export const DEFAULT_DIALOGUE_THEME: DialogueTheme = "sakura";
export const dialogueThemeSchema = z.enum(DIALOGUE_THEMES.map((t) => t.id) as [DialogueTheme, ...DialogueTheme[]]);

/** Nameplate colours offered in the editor; any #rrggbb is accepted. */
export const NAME_COLOR_SWATCHES = ["#d6457f", "#9b5de5", "#3a86ff", "#16a37f", "#f08a24", "#c0392b", "#5b6b8c", "#b4508c"] as const;
/** Auto colours, by cast order, for characters without one. */
const AUTO_NAME_COLORS = ["#d6457f", "#6f5cf2", "#2f7de1", "#13906f", "#e0761a", "#b4508c"];
export const PLAYER_NAME_COLOR = "#6b7280";
export function autoNameColor(index: number) {
  return AUTO_NAME_COLORS[((index % AUTO_NAME_COLORS.length) + AUTO_NAME_COLORS.length) % AUTO_NAME_COLORS.length];
}

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #d6457f");
const pct = (min: number, max: number) => z.number().finite().min(min).max(max);

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------
export const characterDisplaySchema = z.object({
  scale: pct(SCALE_RANGE.min, SCALE_RANGE.max).default(SCALE_RANGE.default),
  x: pct(X_RANGE.min, X_RANGE.max).nullable().default(null),
  y: pct(Y_RANGE.min, Y_RANGE.max).default(Y_RANGE.default),
  /** Nameplate colour; null = an automatic colour by cast order. */
  nameColor: hexColor.nullable().default(null),
  /** Dialogue box theme when this character speaks; null = the story's theme. */
  theme: dialogueThemeSchema.nullable().default(null),
});
export type CharacterDisplay = z.infer<typeof characterDisplaySchema>;
export const DEFAULT_CHARACTER_DISPLAY: CharacterDisplay = characterDisplaySchema.parse({});

/** A scene (location) override: only the fields that are set replace the character's defaults. */
export const displayOverrideSchema = z.object({
  scale: pct(SCALE_RANGE.min, SCALE_RANGE.max).optional(),
  x: pct(X_RANGE.min, X_RANGE.max).optional(),
  y: pct(Y_RANGE.min, Y_RANGE.max).optional(),
});
export type DisplayOverride = z.infer<typeof displayOverrideSchema>;

/** Per-location overrides, keyed by character id. */
export const locationDisplaySchema = z
  .record(z.uuid(), displayOverrideSchema)
  .default({})
  .refine((r) => Object.keys(r).length <= 24, "Too many character overrides on one location");
export type LocationDisplay = z.infer<typeof locationDisplaySchema>;

/** Never throws: anything unreadable falls back to the defaults, field by field. */
export function parseCharacterDisplay(raw: unknown): CharacterDisplay {
  const whole = characterDisplaySchema.safeParse(raw ?? {});
  if (whole.success) return whole.data;
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: Record<string, unknown> = { ...DEFAULT_CHARACTER_DISPLAY };
  for (const k of Object.keys(DEFAULT_CHARACTER_DISPLAY) as (keyof CharacterDisplay)[]) {
    const field = characterDisplaySchema.shape[k].safeParse(obj[k]);
    if (field.success) out[k] = field.data;
  }
  return out as CharacterDisplay;
}

export function parseLocationDisplay(raw: unknown): LocationDisplay {
  if (!raw || typeof raw !== "object") return {};
  const out: LocationDisplay = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = displayOverrideSchema.safeParse(v);
    if (parsed.success && z.uuid().safeParse(id).success && Object.keys(parsed.data).length) out[id] = parsed.data;
  }
  return out;
}

export function isEmptyOverride(o: DisplayOverride | undefined) {
  return !o || (o.scale === undefined && o.x === undefined && o.y === undefined);
}

// ---------------------------------------------------------------------------
// Placement
// ---------------------------------------------------------------------------
export type SpritePlacement = { scale: number; x: number; y: number; heightPct: number };

/**
 * Where a sprite goes: scene override → character default → the story's slot.
 * `slotX` is the automatic position used when no fixed x is set.
 */
export function placeSprite(display: CharacterDisplay | undefined, override: DisplayOverride | undefined, slotX: number): SpritePlacement {
  const d = display ?? DEFAULT_CHARACTER_DISPLAY;
  const scale = clamp(override?.scale ?? d.scale, SCALE_RANGE.min, SCALE_RANGE.max);
  const x = clamp(override?.x ?? d.x ?? slotX, X_RANGE.min, X_RANGE.max);
  const y = clamp(override?.y ?? d.y, Y_RANGE.min, Y_RANGE.max);
  return { scale, x, y, heightPct: (SPRITE_BASE_HEIGHT * scale) / 100 };
}

/** Where a sprite goes when the creator dragged it there: exactly where they left it, whatever the defaults say. */
export function placeExactly(p: { x: number; y: number; scale: number }): SpritePlacement {
  return { x: p.x, y: p.y, scale: p.scale, heightPct: (SPRITE_BASE_HEIGHT * p.scale) / 100 };
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

/** "Left", "Center", "Right" when x matches a preset, else null. */
export function presetFor(x: number | null | undefined) {
  if (x == null) return null;
  return POSITION_PRESETS.find((p) => Math.abs(p.x - x) < 0.5)?.id ?? null;
}

export function describeX(x: number) {
  if (x < 40) return `${Math.round(x)}% · left`;
  if (x > 60) return `${Math.round(x)}% · right`;
  return `${Math.round(x)}% · centre`;
}

export function describeY(y: number) {
  if (Math.abs(y) < 0.5) return "Standing on the bottom edge";
  return y > 0 ? `${Math.round(y)}% lower` : `${Math.round(-y)}% higher`;
}

// ---------------------------------------------------------------------------
// What the player needs to draw a story: live settings, looked up per story
// ---------------------------------------------------------------------------
export type StageDisplay = {
  /** The scenario's default dialogue theme. */
  theme: DialogueTheme | null;
  characters: Record<string, CharacterDisplay>;
  /** location id → character id → override */
  locations: Record<string, LocationDisplay>;
};
export const EMPTY_STAGE_DISPLAY: StageDisplay = { theme: null, characters: {}, locations: {} };
