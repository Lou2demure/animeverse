import { Cloud, Flower2, Heart, Leaf, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { DEFAULT_DIALOGUE_THEME, type DialogueTheme } from "@/lib/visuals/display";

/**
 * Visual novel dialogue window: a translucent, lace-edged panel with a
 * script-lettered nameplate on its upper-left border and a few small
 * decorations. Presentational only; the game screen adds the typewriter,
 * history and input.
 *
 * Colours come from a theme (per character or per story, see
 * lib/visuals/display.ts) plus the speaker's nameplate colour; the shape is
 * the same for everyone. Sizes are in em, so the parent sets the scale.
 */
export function DialogueBox({
  speaker,
  nameColor,
  theme,
  children,
  kind = "dialogue",
  className,
  footer,
  showCaret = true,
}: {
  speaker?: string;
  /** Nameplate colour (#rrggbb). */
  nameColor?: string;
  theme?: DialogueTheme | null;
  kind?: "dialogue" | "narration" | "thought";
  children: React.ReactNode;
  className?: string;
  footer?: React.ReactNode;
  showCaret?: boolean;
}) {
  const t = theme ?? DEFAULT_DIALOGUE_THEME;
  const named = !!speaker && kind !== "narration";
  return (
    <div
      className={cn("vn-theme relative", named && "pt-[0.9em]", className)}
      data-vn-theme={t}
      data-testid="dialogue-box"
      style={{ "--vn-name": nameColor ?? "var(--vn-accent)" } as React.CSSProperties}
    >
      {named && <Nameplate name={speaker!} />}
      <div className="vn-glass relative rounded-[1.35em]">
        {/* lace along the top and bottom edges */}
        <span aria-hidden className="vn-lace pointer-events-none absolute inset-x-[1.2em] -top-[4px] h-[7px]" />
        <span aria-hidden className="vn-lace pointer-events-none absolute inset-x-[1.2em] -bottom-[4px] h-[7px]" />
        {/* inner stitched frame */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-[0.4em] rounded-[1.05em] border-[1.5px] border-dashed"
          style={{ borderColor: "var(--vn-stitch)" }}
        />
        <Decorations theme={t} />

        <div
          className={cn(
            "relative min-h-[5.4em] px-[1.7em] pb-[1.5em] leading-[1.7] sm:px-[2.3em]",
            named ? "pt-[1.6em]" : "pt-[1.25em]",
            kind === "narration" && "italic",
            kind === "thought" && "italic",
          )}
          style={kind === "narration" ? { color: "color-mix(in srgb, var(--vn-text) 82%, transparent)" } : undefined}
        >
          {kind === "thought" && <span aria-hidden style={{ color: "var(--vn-accent)" }}>(</span>}
          {children}
          {kind === "thought" && <span aria-hidden style={{ color: "var(--vn-accent)" }}>)</span>}
          {footer && <div className="mt-3">{footer}</div>}
        </div>

        {showCaret && (
          <span
            aria-hidden
            className="absolute bottom-[0.7em] right-[1.4em] text-[0.8em]"
            style={{ color: "var(--vn-accent)", animation: "caret-bob 1.2s ease-in-out infinite" }}
          >
            <Heart className="h-[1em] w-[1em] fill-current" />
          </span>
        )}
      </div>
    </div>
  );
}

/** The speaker's name in script lettering, on a small lace-edged tab over the top-left border. */
function Nameplate({ name }: { name: string }) {
  return (
    <div className="absolute left-[1.4em] top-0 z-10 flex items-end gap-1 sm:left-[2em]" data-testid="nameplate">
      <div className="vn-glass relative rounded-full px-[0.9em] pb-[0.05em] pt-[0.1em] shadow-none" style={{ borderWidth: "1.5px" }}>
        <span
          className="block whitespace-nowrap font-script text-[1.75em] font-bold leading-[1.15]"
          style={{
            color: "var(--vn-name)",
            textShadow: "0 0 1px #fff, 0 0 2px #fff, 0 1px 0 rgb(255 255 255 / 0.9), 0 2px 8px rgb(0 0 0 / 0.15)",
          }}
        >
          {name}
        </span>
      </div>
      {/* flourish */}
      <svg aria-hidden viewBox="0 0 64 20" className="mb-[0.25em] h-[1.1em] w-auto" style={{ color: "var(--vn-name)" }}>
        <path d="M2 14 C 14 2, 26 20, 38 9 S 54 6, 56 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.75" />
        <path d="M58 8.5c-1.4-1.6-3.8-.4-3.2 1.5.4 1.3 3.2 3.4 3.2 3.4s2.8-2.1 3.2-3.4c.6-1.9-1.8-3.1-3.2-1.5z" fill="currentColor" opacity="0.85" />
      </svg>
    </div>
  );
}

const EMBLEM: Record<DialogueTheme, typeof Flower2> = {
  sakura: Flower2,
  lavender: Moon,
  sky: Cloud,
  mint: Leaf,
  peach: Sun,
  midnight: Moon,
};

/** Sparkles, hearts and a small themed emblem: quiet accents in the corners. */
function Decorations({ theme }: { theme: DialogueTheme }) {
  const Emblem = EMBLEM[theme];
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-visible">
      <span
        className="absolute -right-[0.55em] -top-[0.75em] grid h-[1.9em] w-[1.9em] place-items-center rounded-full border-2"
        style={{ background: "var(--vn-bg-1)", borderColor: "var(--vn-edge)", color: "var(--vn-accent)" }}
      >
        <Emblem className="h-[1.05em] w-[1.05em]" strokeWidth={2.2} />
      </span>
      <Sparkle className="left-[0.6em] top-1/2 h-[0.85em] w-[0.85em] -translate-y-1/2" delay={0} />
      <Sparkle className="bottom-[0.75em] left-[1.5em] h-[0.5em] w-[0.5em]" delay={1.1} />
      <Sparkle className="right-[2.6em] top-[1em] h-[0.55em] w-[0.55em]" delay={0.6} />
      <Sparkle className="right-[0.65em] top-1/2 h-[1em] w-[1em] -translate-y-1/2" delay={1.7} />
      <Heart className="absolute right-[1.55em] top-[1.55em] h-[0.65em] w-[0.65em] fill-current opacity-70" style={{ color: "var(--vn-accent)" }} />
    </div>
  );
}

function Sparkle({ className, delay }: { className: string; delay: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      data-twinkle
      className={cn("absolute", className)}
      style={{ color: "var(--vn-accent-2)", filter: "drop-shadow(0 0 2px var(--vn-accent))", animation: `vn-twinkle 3.2s ease-in-out ${delay}s infinite` }}
    >
      <path d="M12 0C13 8 16 11 24 12 16 13 13 16 12 24 11 16 8 13 0 12 8 11 11 8 12 0Z" fill="currentColor" />
    </svg>
  );
}
