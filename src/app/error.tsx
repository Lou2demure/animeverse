"use client";

import { Button } from "@/components/ui/button";

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="vn-panel max-w-md rounded-2xl p-8 text-center">
        <h1 className="font-display text-2xl text-ink">The scene faltered.</h1>
        <p className="mt-2 text-sm text-ink-muted">Something went wrong while loading this page.</p>
        {error.digest && <p className="mt-2 font-mono text-xs text-ink-faint">Ref: {error.digest}</p>}
        <Button className="mt-6" onClick={reset}>
          Try again
        </Button>
      </div>
    </main>
  );
}
