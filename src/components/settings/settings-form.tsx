"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Toggle } from "@/components/ui/field";
import { Panel, SectionHeader } from "@/components/ui/panel";
import type { UserSettings } from "@/lib/data/types";
import { saveSettingsAction } from "@/lib/settings/actions";

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : "Save settings"}
    </Button>
  );
}

export type StorytellerOptions = {
  serverDefault: "anthropic" | "local" | "mock";
  claude: { available: boolean; model: string };
  byok: { available: boolean; model: string };
  local: { available: boolean; model: string };
};

const PROVIDER_NAME = { anthropic: "Claude", local: "Local model", mock: "Demo storyteller" } as const;

export function SettingsForm({
  displayName,
  settings,
  storytellers,
  hasOwnKey = false,
}: {
  displayName: string;
  settings: UserSettings;
  storytellers: StorytellerOptions;
  hasOwnKey?: boolean;
}) {
  const [state, action] = useActionState(saveSettingsAction, undefined);
  const [textSpeed, setTextSpeed] = useState(settings.textSpeed);
  const [delay, setDelay] = useState(settings.autoAdvanceDelayMs);
  const [scale, setScale] = useState(settings.dialogueFontScale);

  return (
    <form action={action} className="space-y-8">
      <Panel className="p-6">
        <SectionHeader kicker="Profile" title="How you appear" />
        <Field label="Display name" htmlFor="displayName" hint="Characters use this when you play as yourself.">
          <Input id="displayName" name="displayName" defaultValue={displayName} maxLength={60} required />
        </Field>
      </Panel>

      <Panel className="p-6">
        <SectionHeader kicker="Appearance" title="Theme and motion" />
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="Theme" htmlFor="theme">
            <Select id="theme" name="theme" defaultValue={settings.theme}>
              <option value="dark">Moonlit (dark)</option>
              <option value="light">Paper lantern (light)</option>
              <option value="system">Match my device</option>
            </Select>
          </Field>
          <div className="self-end">
            <Toggle
              name="reduceMotion"
              defaultChecked={settings.reduceMotion}
              label="Reduce motion"
              description="Turns off falling petals, transitions and text animation."
            />
          </div>
        </div>
      </Panel>

      <Panel className="p-6" data-testid="storyteller-settings">
        <SectionHeader kicker="Story AI" title="Storyteller" />
        <Field
          label="Who tells your stories"
          htmlFor="storyteller"
          hint="Hosted Claude uses your AI credits. Your own Claude API key bills your Anthropic account instead. A local model runs free on your own computer."
        >
          <Select id="storyteller" name="storyteller" defaultValue={settings.storyteller}>
            <option value="default">Server default ({PROVIDER_NAME[storytellers.serverDefault]})</option>
            <option value="local" disabled={!storytellers.local.available && settings.storyteller !== "local"}>
              Local model, free{storytellers.local.available ? ` (${storytellers.local.model})` : " (not set up)"}
            </option>
            <option value="claude" disabled={!storytellers.claude.available && settings.storyteller !== "claude"}>
              Hosted Claude, uses credits{storytellers.claude.available ? ` (${storytellers.claude.model})` : " (not set up)"}
            </option>
            <option value="byok" disabled={(!storytellers.byok.available || !hasOwnKey) && settings.storyteller !== "byok"}>
              Claude on my own API key{!storytellers.byok.available ? " (turned off)" : hasOwnKey ? "" : " (add a key first)"}
            </option>
          </Select>
        </Field>
        {!storytellers.local.available && (
          <p className="mt-3 text-sm text-ink-muted">
            To play free and unlimited, install Ollama and set <code>LOCAL_AI_MODEL</code> in <code>.env.local</code>.
            The steps are in <code>docs/LOCAL_AI.md</code>.
          </p>
        )}
      </Panel>

      <Panel className="p-6">
        <SectionHeader kicker="Gameplay" title="Reading and story" />
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={`Text speed · ${textSpeed === 0 ? "instant" : `${textSpeed} chars/s`}`} htmlFor="textSpeed">
            <input
              id="textSpeed"
              name="textSpeed"
              type="range"
              min={0}
              max={200}
              step={5}
              value={textSpeed}
              onChange={(e) => setTextSpeed(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          </Field>
          <Field label={`Auto-advance delay · ${(delay / 1000).toFixed(1)}s`} htmlFor="autoAdvanceDelayMs">
            <input
              id="autoAdvanceDelayMs"
              name="autoAdvanceDelayMs"
              type="range"
              min={500}
              max={10000}
              step={250}
              value={delay}
              onChange={(e) => setDelay(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          </Field>
          <Field label={`Dialogue text size · ${Math.round(scale * 100)}%`} htmlFor="dialogueFontScale">
            <input
              id="dialogueFontScale"
              name="dialogueFontScale"
              type="range"
              min={0.8}
              max={1.5}
              step={0.05}
              value={scale}
              onChange={(e) => setScale(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          </Field>
          <div className="self-end">
            <Toggle
              name="showRelationshipHud"
              defaultChecked={settings.showRelationshipHud}
              label="Show relationship overview"
              description="Relationship values are hidden by default to keep characters unpredictable."
            />
          </div>
        </div>
        <p
          className="mt-6 rounded-xl bg-black/30 px-5 py-4 leading-relaxed text-white/90"
          style={{ fontSize: `${scale}rem` }}
        >
          &ldquo;You came back. I wasn&apos;t sure you would.&rdquo;
        </p>
      </Panel>

      <div className="flex items-center gap-4">
        <SaveButton />
        {state?.ok && (
          <span key={state.savedAt} className="flex animate-fade-up items-center gap-1 text-sm text-success" role="status">
            <Check className="h-4 w-4" /> Saved
          </span>
        )}
        {state?.error && (
          <span className="text-sm text-danger" role="alert">
            {state.error}
          </span>
        )}
      </div>
    </form>
  );
}
