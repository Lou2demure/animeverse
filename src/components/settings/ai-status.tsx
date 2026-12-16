"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

type PingResult =
  | { ok: true; reply: string; mood: string; provider: string; model: string; isMock: boolean; latencyMs: number }
  | { ok: false; error: string };

/** Sends one tiny request through the full AI pipeline (auth, rate limit, validation, logging). */
export function AIConnectionTest() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PingResult | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    const started = performance.now();
    try {
      const res = await fetch("/api/ai/ping", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Hello from the settings page" }),
      });
      const body = await res.json();
      setResult(
        res.ok
          ? { ok: true, ...body, latencyMs: Math.round(performance.now() - started) }
          : { ok: false, error: body.error ?? `Request failed (${res.status})` },
      );
    } catch {
      setResult({ ok: false, error: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Button variant="secondary" size="sm" onClick={run} disabled={busy} icon={<Sparkles className="h-4 w-4" />}>
        {busy ? "Asking the narrator…" : "Test AI connection"}
      </Button>
      {result?.ok && (
        <div className="rounded-xl bg-success/10 px-4 py-3 text-sm" role="status">
          <p className="text-ink">{result.reply}</p>
          <p className="mt-1 text-xs text-ink-muted">
            {result.isMock ? "Demo storyteller (mock)" : `${result.provider} · ${result.model}`} · {result.latencyMs} ms
          </p>
        </div>
      )}
      {result && !result.ok && (
        <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
          {result.error}
        </p>
      )}
    </div>
  );
}
