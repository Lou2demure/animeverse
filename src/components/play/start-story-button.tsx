"use client";

import { useState, useTransition } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { startStoryAction } from "@/lib/story/actions";

/** Starts a new playthrough and opens the game screen. */
export function StartStoryButton({
  scenarioId,
  label = "Start story",
  size = "lg",
  variant,
}: {
  scenarioId: string;
  label?: string;
  size?: "sm" | "md" | "lg";
  variant?: "primary" | "secondary";
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size={size}
        variant={variant}
        disabled={pending}
        icon={pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        onClick={() =>
          start(async () => {
            setError(null);
            // On success the action redirects to the game screen.
            const res = await startStoryAction(scenarioId);
            if (res && !res.ok) setError(res.error);
          })
        }
      >
        {pending ? "Setting the scene…" : label}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
