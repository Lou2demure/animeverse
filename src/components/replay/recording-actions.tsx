"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { deleteRecordingAction, resetReplayAction } from "@/lib/replay/actions";

/** Restart: forget the saved place and start the replay from the first line. */
export function RestartReplayButton({ recordingId }: { recordingId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={<RotateCcw className="h-4 w-4" />}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await resetReplayAction(recordingId);
        router.push(`/replay/${recordingId}?from=start`);
      }}
    >
      Restart
    </Button>
  );
}

export function DeleteRecordingButton({ recordingId, title }: { recordingId: string; title: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <ConfirmButton
        variant="ghost"
        icon={<Trash2 className="h-4 w-4" />}
        title={`Delete the recording "${title}"?`}
        body="This saved replay is deleted for good. Your stories, scenarios, characters and art stay as they are."
        ariaLabel="Delete recording"
        onConfirm={async () => {
          const res = await deleteRecordingAction(recordingId);
          if (!res.ok) setError(res.error);
          else router.refresh();
        }}
      >
        <span className="sr-only sm:not-sr-only">Delete</span>
      </ConfirmButton>
      {error && <span className="text-xs text-danger">{error}</span>}
    </>
  );
}
