"use client";

import { useActionState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Panel, SectionHeader } from "@/components/ui/panel";
import { removeOwnKeyAction, saveOwnKeyAction } from "@/lib/settings/ai-key-actions";

function SaveKey() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" disabled={pending} icon={<KeyRound className="h-3.5 w-3.5" />}>
      {pending ? "Checking…" : "Save key"}
    </Button>
  );
}

/** Bring your own key: the key goes to the server once and never comes back to the browser. */
export function OwnKeyPanel({ enabled, hint }: { enabled: boolean; hint: string | null }) {
  const [state, save] = useActionState(saveOwnKeyAction, undefined);
  const [removing, startRemove] = useTransition();
  const shownHint = state?.hint ?? hint;

  return (
    <Panel className="p-6" data-testid="own-key">
      <SectionHeader kicker="Optional" title="Your own Claude API key" />
      {!enabled ? (
        <p className="text-sm text-ink-muted">Own API keys are turned off on this server.</p>
      ) : (
        <>
          <p className="mb-4 text-sm text-ink-muted">
            Only for &ldquo;Describe with AI&rdquo; on character art: descriptions are billed to your Anthropic account and
            don&rsquo;t use credits. The key is encrypted on the server and never shown again.
          </p>
          {shownHint && (
            <div className="mb-4 flex items-center justify-between gap-3 text-sm">
              <span className="text-ink">
                Saved key: <code>{shownHint}</code>
              </span>
              <Button
                variant="danger"
                size="sm"
                disabled={removing}
                onClick={() => startRemove(async () => void (await removeOwnKeyAction()))}
              >
                {removing ? "Removing…" : "Remove"}
              </Button>
            </div>
          )}
          <form action={save} className="space-y-3">
            <Field label={shownHint ? "Replace key" : "API key"} htmlFor="apiKey" hint="From console.anthropic.com → API keys.">
              <Input id="apiKey" name="apiKey" type="password" autoComplete="off" placeholder="sk-ant-…" required />
            </Field>
            <SaveKey />
            {state?.error && <p className="text-sm text-danger">{state.error}</p>}
            {state?.ok && (
              <p className="text-sm text-success">
                {state.note ?? "Key saved."} Pick &ldquo;Claude on my own API key&rdquo; under AI image descriptions to use it.
              </p>
            )}
          </form>
        </>
      )}
    </Panel>
  );
}
