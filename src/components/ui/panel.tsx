import type { ComponentProps } from "react";
import { cn } from "@/lib/utils/cn";

/**
 * The signature "visual-novel window": frosted glass with corner ornaments.
 * Use `ornate` for focal panels (dialogue, hero cards).
 */
export function Panel({
  className,
  ornate = false,
  children,
  ...rest
}: ComponentProps<"div"> & { ornate?: boolean }) {
  return (
    <div className={cn("vn-panel relative rounded-2xl", className)} {...rest}>
      {ornate && <Ornaments />}
      {children}
    </div>
  );
}

function Ornaments() {
  const corner = "pointer-events-none absolute h-4 w-4 border-gold/70";
  return (
    <>
      <span aria-hidden className={cn(corner, "left-2 top-2 rounded-tl-md border-l border-t")} />
      <span aria-hidden className={cn(corner, "right-2 top-2 rounded-tr-md border-r border-t")} />
      <span aria-hidden className={cn(corner, "bottom-2 left-2 rounded-bl-md border-b border-l")} />
      <span aria-hidden className={cn(corner, "bottom-2 right-2 rounded-br-md border-b border-r")} />
    </>
  );
}

export function Badge({
  tone = "default",
  className,
  ...rest
}: ComponentProps<"span"> & { tone?: "default" | "accent" | "gold" | "violet" | "success" | "danger" }) {
  const tones = {
    default: "bg-line text-ink-muted",
    accent: "bg-accent-soft text-accent",
    gold: "bg-gold/15 text-gold",
    violet: "bg-violet/15 text-violet",
    success: "bg-success/15 text-success",
    danger: "bg-danger/15 text-danger",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.12em]",
        tones[tone],
        className,
      )}
      {...rest}
    />
  );
}

export function SectionHeader({
  title,
  kicker,
  action,
  className,
}: {
  title: string;
  kicker?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-4 flex items-end justify-between gap-4", className)}>
      <div>
        {kicker && <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">{kicker}</p>}
        <h2 className="font-display text-xl font-semibold text-ink sm:text-2xl">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center",
        className,
      )}
    >
      {icon && <div className="mb-3 text-accent">{icon}</div>}
      <p className="font-display text-lg text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-ink-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Something couldn't be shown; says what and that nothing was lost. */
export function ErrorNotice({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="vn-panel mx-auto grid max-w-xl gap-3 rounded-2xl px-6 py-6 text-center" role="alert" data-testid="error-notice">
      <p className="font-display text-xl font-semibold text-ink">{title}</p>
      <p className="text-sm text-ink-muted">{body}</p>
      {action && <div>{action}</div>}
    </div>
  );
}
