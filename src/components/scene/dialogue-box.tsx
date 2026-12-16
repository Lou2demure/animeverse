import { cn } from "@/lib/utils/cn";

/**
 * Visual-novel dialogue window with a speaker nameplate. Presentational only;
 * the Phase 3 game screen wraps it with typewriter, history and input.
 */
export function DialogueBox({
  speaker,
  speakerColor,
  children,
  kind = "dialogue",
  className,
  footer,
}: {
  speaker?: string;
  speakerColor?: string;
  kind?: "dialogue" | "narration" | "thought";
  children: React.ReactNode;
  className?: string;
  footer?: React.ReactNode;
}) {
  return (
    <div className={cn("relative", className)}>
      {speaker && kind !== "narration" && (
        <div
          className="absolute -top-4 left-6 z-10 rounded-lg px-4 py-1 font-display text-sm font-semibold tracking-wider text-white shadow-lg sm:left-10 sm:text-base"
          style={{ background: speakerColor ?? "linear-gradient(90deg, var(--accent), var(--violet))" }}
        >
          {speaker}
        </div>
      )}
      <div
        className={cn(
          "vn-panel rounded-2xl border-line-strong px-6 pb-5 pt-7 sm:px-10 sm:pb-7 sm:pt-9",
          "bg-[linear-gradient(180deg,rgb(18_14_42/0.82),rgb(10_8_26/0.92))] text-white",
        )}
      >
        <div
          className={cn(
            "text-[15px] leading-relaxed sm:text-lg",
            kind === "narration" && "italic text-white/80",
            kind === "thought" && "text-violet-200/90 italic",
          )}
        >
          {children}
        </div>
        {footer && <div className="mt-4">{footer}</div>}
        <span
          aria-hidden
          className="absolute bottom-3 right-5 text-accent"
          style={{ animation: "caret-bob 1.2s ease-in-out infinite" }}
        >
          ▼
        </span>
      </div>
    </div>
  );
}
