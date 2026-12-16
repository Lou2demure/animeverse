import Link from "next/link";
import { cn } from "@/lib/utils/cn";

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <Link href="/" className={cn("group inline-flex items-center gap-2.5", className)} aria-label="Animeverse home">
      <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-[conic-gradient(from_200deg,var(--accent),var(--violet),var(--gold),var(--accent))] shadow-glow">
        <span className="grid h-[30px] w-[30px] place-items-center rounded-[10px] bg-bg font-display text-lg font-bold text-accent">
          物
        </span>
      </span>
      {!compact && (
        <span className="font-display text-xl font-semibold tracking-wide text-ink group-hover:text-accent">
          Animeverse
        </span>
      )}
    </Link>
  );
}
