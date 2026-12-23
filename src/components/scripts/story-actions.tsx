"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, LibraryBig, Loader2, PencilLine, Plus, Trash2 } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Modal } from "@/components/ui/modal";
import type { ScenarioSummary } from "@/lib/data/types";
import { copyRecordingToScriptAction, copyStoryToScriptAction, createScriptAction, deleteScriptAction, duplicateScriptAction } from "@/lib/scripts/actions";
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

/** Starts a new story in one scenario and opens the script editor. */
export function WriteStoryButton({ scenarioId, label = "Write a story", size = "lg", variant }: { scenarioId: string; label?: string; size?: "sm" | "md" | "lg"; variant?: "primary" | "secondary" }) {
  const { pending, error, run } = useRun();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size={size} variant={variant} disabled={pending} icon={pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PencilLine className="h-4 w-4" />} onClick={() => run(() => createScriptAction(scenarioId))}>
        {pending ? "Opening the editor…" : label}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** "New story" where no scenario is implied: asks which one first. */
export function NewStoryButton({ scenarios, size = "md" }: { scenarios: ScenarioSummary[]; size?: "sm" | "md" | "lg" }) {
  const [open, setOpen] = useState(false);
  const { pending, error, run } = useRun();
  if (!scenarios.length) {
    return (
      <ButtonLink href="/scenarios/new" size={size} icon={<LibraryBig className="h-4 w-4" />}>
        Create a scenario first
      </ButtonLink>
    );
  }
  return (
    <>
      <Button size={size} icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>
        New story
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Which scenario is it set in?" className="w-[min(94vw,560px)]">
        <div className="grid gap-3 p-5" data-testid="choose-scenario">
          <p className="text-sm text-ink-muted">Your story can use that scenario&rsquo;s characters and places.</p>
          <ul className="grid gap-2">
            {scenarios.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => createScriptAction(s.id))}
                  className="w-full rounded-xl border border-line px-4 py-3 text-left transition hover:border-accent/60 hover:bg-accent-soft disabled:opacity-50"
                >
                  <span className="block font-display text-base text-ink">{s.title}</span>
                  <span className="block text-xs text-ink-muted">
                    {s.characterCount} character{s.characterCount === 1 ? "" : "s"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <ErrorText>{error}</ErrorText>
        </div>
      </Modal>
    </>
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
        body="The story and its script are deleted for good. The scenario, characters and artwork stay."
        ariaLabel="Delete story"
        onConfirm={() => run(() => deleteScriptAction(scriptId), true)}
      >
        {null}
      </ConfirmButton>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** Copies an old AI story (or one of its recordings) into a script. The original stays. */
export function CopyToEditorButton({ from }: { from: { storyId: string } | { recordingId: string } }) {
  const { pending, error, run } = useRun();
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        icon={pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PencilLine className="h-4 w-4" />}
        onClick={() => run(() => ("storyId" in from ? copyStoryToScriptAction(from.storyId) : copyRecordingToScriptAction(from.recordingId)))}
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
        body="This story and its dialogue are deleted for good. The scenario and characters stay."
        ariaLabel="Delete story"
        onConfirm={() => run(() => deleteStoryAction(storyId), true)}
      >
        {null}
      </ConfirmButton>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
