"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, PencilLine, Plus, Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { copyStoryToScriptAction, deleteScriptAction, duplicateScriptAction } from "@/lib/scripts/actions";
import { deleteStoryAction } from "@/lib/story/actions";
import type { ActionResult } from "@/lib/utils/action-result";

/** Runs a server action that opens another page (or refreshes this one) when it works. */
function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<ActionResult | undefined>, refresh = false) =>
    start(async () => {
      setError(null);
      try {
        const res = await action();
        if (res && !res.ok) setError(res.error);
        else if (refresh) router.refresh();
      } catch (err) {
        if (err && typeof err === "object" && "digest" in err) throw err; // a redirect
        setError("Something went wrong. Check your connection and try again.");
      }
    });
  return { pending, error, run };
}

const ErrorText = ({ children }: { children: string | null }) =>
  children && (
    <p role="alert" className="text-sm text-danger">
      {children}
    </p>
  );

export function NewStoryButton({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return (
    <ButtonLink href="/stories/new" size={size} icon={<Plus className="h-4 w-4" />}>
      New story
    </ButtonLink>
  );
}

export function DuplicateScriptButton({ scriptId }: { scriptId: string }) {
  const { pending, error, run } = useRun();
  return (
    <>
      <Button variant="ghost" size="sm" className="px-2.5" disabled={pending} icon={<Copy className="h-4 w-4" />} aria-label="Duplicate story" title="Duplicate story" onClick={() => run(() => duplicateScriptAction(scriptId), true)} />
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export function DeleteScriptButton({ scriptId, title }: { scriptId: string; title: string }) {
  const { error, run } = useRun();
  return (
    <>
      <ConfirmButton
        variant="ghost"
        className="px-2.5"
        icon={<Trash2 className="h-4 w-4" />}
        title={`Delete "${title}"?`}
        body="The story and its script are deleted for good. Your characters and artwork stay."
        ariaLabel="Delete story"
        onConfirm={() => run(() => deleteScriptAction(scriptId), true)}
      >
        {null}
      </ConfirmButton>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** Copies an old AI story into a script. The original stays. */
export function CopyToEditorButton({ storyId }: { storyId: string }) {
  const { pending, error, run } = useRun();
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        icon={pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PencilLine className="h-4 w-4" />}
        onClick={() => run(() => copyStoryToScriptAction(storyId))}
      >
        {pending ? "Copying…" : "Copy to editor"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export function DeleteLegacyStoryButton({ storyId, title }: { storyId: string; title: string }) {
  const { error, run } = useRun();
  return (
    <>
      <ConfirmButton
        variant="ghost"
        className="px-2.5"
        icon={<Trash2 className="h-4 w-4" />}
        title={`Delete "${title}"?`}
        body="This story and its dialogue are deleted for good. Your characters stay."
        ariaLabel="Delete story"
        onConfirm={() => run(() => deleteStoryAction(storyId), true)}
      >
        {null}
      </ConfirmButton>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
