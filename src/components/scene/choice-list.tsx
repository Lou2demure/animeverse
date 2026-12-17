"use client";

import { cn } from "@/lib/utils/cn";
import { DEFAULT_DIALOGUE_THEME, type DialogueTheme } from "@/lib/visuals/display";

/**
 * Player choices, shown under the dialogue box in the same visual language
 * (theme colours, lace-free glass, rounded). Two columns on wider screens,
 * stacked on phones; an odd last choice spans the row so the grid stays tidy.
 * After a pick, the chosen option glows and the others fade while the story
 * continues.
 */
export function ChoiceList({
  choices,
  onChoice,
  theme,
  picked = null,
  fontScale = 1,
}: {
  choices: string[];
  onChoice: (index: number) => void;
  theme?: DialogueTheme | null;
  /** Index of the choice being sent; disables the list. */
  picked?: number | null;
  fontScale?: number;
}) {
  const busy = picked !== null;
  const single = choices.length === 1;
  return (
    <div
      className={cn("vn-theme grid gap-2.5 sm:gap-3", !single && "sm:grid-cols-2")}
      data-vn-theme={theme ?? DEFAULT_DIALOGUE_THEME}
      role="group"
      aria-label="Choices"
      aria-busy={busy || undefined}
      style={{ fontSize: `${fontScale}em` }}
    >
      {choices.map((c, i) => {
        const isPicked = picked === i;
        const spanRow = !single && choices.length % 2 === 1 && i === choices.length - 1;
        return (
          <button
            key={`${i}-${c}`}
            type="button"
            data-sfx="choice"
            onClick={() => onChoice(i)}
            disabled={busy}
            aria-pressed={isPicked || undefined}
            data-testid="choice"
            className={cn(
              "vn-glass group relative flex items-center gap-3 rounded-2xl px-4 py-3 text-left text-[0.95em] leading-snug sm:px-5 sm:py-3.5",
              "transition duration-200 ease-out",
              !busy && "hover:-translate-y-0.5 hover:[background:var(--vn-hover)] hover:shadow-[0_10px_24px_-8px_var(--vn-shadow),0_0_0_3px_color-mix(in_srgb,var(--vn-accent)_35%,transparent)]",
              "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--vn-accent)_55%,transparent)]",
              busy && !isPicked && "opacity-45 saturate-50",
              isPicked && "animate-[vn-choice-pick_0.5s_ease] shadow-[0_0_0_3px_var(--vn-accent),0_10px_28px_-6px_var(--vn-shadow)]",
              spanRow && "sm:col-span-2 sm:mx-auto sm:w-[calc(50%-0.375rem)]",
              single && "sm:mx-auto sm:w-2/3",
            )}
          >
            <span
              aria-hidden
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full font-display text-sm font-semibold text-white shadow-sm transition group-hover:scale-110"
              style={{ background: "var(--vn-accent)" }}
            >
              {i + 1}
            </span>
            <span className="min-w-0 flex-1 break-words">{c}</span>
          </button>
        );
      })}
    </div>
  );
}
