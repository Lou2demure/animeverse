"use client";

import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="vn-panel mx-auto mt-10 max-w-lg rounded-2xl p-8 text-center">
      <h1 className="font-display text-2xl text-ink">This page couldn&apos;t load.</h1>
      <p className="mt-2 text-sm text-ink-muted">Your saved data is safe. Try again, or come back in a moment.</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-ink-faint">Ref: {error.digest}</p>}
      <Button className="mt-6" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}
