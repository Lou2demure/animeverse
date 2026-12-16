"use client";

/**
 * Last-resort error page, used only when the root layout itself fails.
 * It replaces the whole document, so it carries its own minimal styles.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", background: "#120f1c", color: "#f4eefc", fontFamily: "system-ui, sans-serif" }}>
        <title>Something went wrong</title>
        <main style={{ maxWidth: 420, padding: 32, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>The scene faltered.</h1>
          <p style={{ opacity: 0.75 }}>Something went wrong while loading the app. Your saved stories are safe.</p>
          {digest && <p style={{ fontFamily: "monospace", fontSize: 12, opacity: 0.5 }}>Ref: {digest}</p>}
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 16, padding: "10px 20px", borderRadius: 999, border: 0, background: "#e86fa6", color: "white", fontWeight: 600, cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
