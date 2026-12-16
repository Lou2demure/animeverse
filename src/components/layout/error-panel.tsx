"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Shared body of the error pages: what happened, a retry, and a way out. Never shows raw error text. */
export function ErrorPanel({
  title,
  body,
  error,
  retry,
  back,
}: {
  title: string;
  body: string;
  error: unknown;
  retry: () => void;
  back?: { href: string; label: string };
}) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <div className="vn-panel mx-auto max-w-lg rounded-2xl p-8 text-center" role="alert" data-testid="error-panel">
      <h1 className="font-display text-2xl text-ink">{title}</h1>
      <p className="mt-2 text-sm text-ink-muted">{body}</p>
      {digest && <p className="mt-2 font-mono text-xs text-ink-faint">Ref: {digest}</p>}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button onClick={() => retry()}>Try again</Button>
        {back && (
          <Link href={back.href} className="inline-flex items-center rounded-full px-4 py-2 text-sm text-ink-muted hover:bg-accent-soft hover:text-ink">
            {back.label}
          </Link>
        )}
      </div>
    </div>
  );
}
