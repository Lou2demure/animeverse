"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { MOBILE_HIDDEN, NAV_ITEMS } from "./nav-items";

function useActive() {
  const pathname = usePathname();
  return (href: string) => pathname === href || pathname.startsWith(`${href}/`);
}

/** Desktop side rail. */
export function SideNav() {
  const isActive = useActive();
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
              active ? "bg-accent-soft text-ink" : "text-ink-muted hover:bg-line hover:text-ink",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent transition-opacity",
                active ? "opacity-100" : "opacity-0",
              )}
            />
            <Icon className={cn("h-[18px] w-[18px]", active ? "text-accent" : "group-hover:text-accent")} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Mobile bottom tab bar (Settings lives in the top bar on mobile). */
export function BottomNav() {
  const isActive = useActive();
  return (
    <nav
      aria-label="Main"
      className="vn-panel fixed inset-x-3 bottom-3 z-40 grid grid-cols-6 rounded-2xl px-0.5 py-1.5 lg:hidden"
    >
      {NAV_ITEMS.filter((i) => !MOBILE_HIDDEN.has(i.href)).map(({ href, label, icon: Icon }) => {
        const active = isActive(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] tracking-wide",
              active ? "text-accent" : "text-ink-muted",
            )}
          >
            <Icon className="h-5 w-5" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
