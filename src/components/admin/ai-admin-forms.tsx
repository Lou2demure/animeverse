"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Toggle } from "@/components/ui/field";
import { Panel, SectionHeader } from "@/components/ui/panel";
import {
  adjustCreditsAction,
  saveSettingsAction,
  savePriceAction,
  setPausedAction,
  type AdminActionState,
} from "@/lib/admin/ai-actions";
import type { AdminSettings } from "@/lib/ai/admin";

function Submit({ children, variant }: { children: React.ReactNode; variant?: "primary" | "danger" | "secondary" }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant={variant} disabled={pending}>
      {pending ? "Saving…" : children}
    </Button>
  );
}

function Result({ state }: { state: AdminActionState }) {
  if (state?.error) return <p className="whitespace-pre-line text-sm text-danger" role="alert">{state.error}</p>;
  if (state?.message) return <p className="text-sm text-success" role="status">{state.message}</p>;
  return null;
}

export function PauseControl({ paused, reason }: { paused: boolean; reason: string | null }) {
  const [state, action] = useActionState(setPausedAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3" data-testid="pause-control">
      <input type="hidden" name="paused" value={paused ? "false" : "true"} />
      {!paused && <Input name="reason" placeholder="Reason (optional)" className="w-56" maxLength={200} />}
      {paused ? (
        <Button type="submit" size="sm" icon={<Play className="h-3.5 w-3.5" />}>
          Resume hosted AI
        </Button>
      ) : (
        <Button type="submit" size="sm" variant="danger" icon={<Pause className="h-3.5 w-3.5" />}>
          Pause hosted AI
        </Button>
      )}
      {paused && reason && <span className="text-sm text-ink-muted">Reason: {reason}</span>}
      <Result state={state} />
    </form>
  );
}

const NUM: { name: keyof AdminSettings; label: string; hint?: string; step?: string }[] = [
  { name: "monthly_budget_usd", label: "Monthly budget (USD)", hint: "All hosted AI, all players.", step: "0.01" },
  { name: "daily_budget_usd", label: "Daily budget (USD)", hint: "Resets at midnight UTC.", step: "0.01" },
  { name: "user_monthly_limit_usd", label: "Per-player monthly limit (USD)", step: "0.01" },
  { name: "user_daily_limit_usd", label: "Per-player daily limit (USD)", step: "0.01" },
  { name: "free_monthly_credits", label: "Free credits per player per month" },
  { name: "credits_per_usd", label: "Credits per US dollar of model cost" },
  { name: "user_daily_request_limit", label: "Hosted calls per player per day" },
  { name: "rate_limit_per_minute", label: "Requests per player per minute", hint: "All modes, including own keys and local." },
  { name: "max_concurrent_per_user", label: "Requests running at once per player" },
  { name: "max_output_tokens", label: "Max output tokens per call", hint: "Includes thinking. Too low makes turns fail and retry." },
];

export function SettingsEditor({ settings, tasks, defaults }: { settings: AdminSettings; tasks: { task: string; current: string }[]; defaults: string }) {
  const [state, action] = useActionState(saveSettingsAction, undefined);
  return (
    <Panel className="p-6">
      <SectionHeader kicker="Controls" title="Budgets and limits" />
      <form action={action} className="space-y-6" data-testid="ai-settings-form">
        <div className="grid gap-4 sm:grid-cols-2">
          {NUM.map((f) => (
            <Field key={f.name} label={f.label} htmlFor={f.name} hint={f.hint}>
              <Input id={f.name} name={f.name} type="number" min={0} step={f.step ?? "1"} defaultValue={String(settings[f.name])} required />
            </Field>
          ))}
          <Field label="Alert at (% of budget)" htmlFor="alert_thresholds" hint="Comma-separated. Each fires once per day and month.">
            <Input id="alert_thresholds" name="alert_thresholds" defaultValue={settings.alert_thresholds.join(", ")} />
          </Field>
        </div>
        <Toggle
          name="batch_background"
          defaultChecked={settings.batch_background}
          label="Batch background work (50% off)"
          description="Reserved for non-interactive jobs. See docs/AI_COSTS.md for what runs through the Batch API."
        />
        <div>
          <h3 className="mb-1 text-sm font-medium text-ink">Model routing</h3>
          <p className="mb-3 text-xs text-ink-muted">Leave blank to use the server default. {defaults}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {tasks.map((t) => (
              <Field key={t.task} label={t.task} htmlFor={`route_${t.task}`}>
                <Input id={`route_${t.task}`} name={`route_${t.task}`} defaultValue={settings.model_routing[t.task] ?? ""} placeholder={t.current} />
              </Field>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Submit>Save controls</Submit>
          <Result state={state} />
        </div>
      </form>
    </Panel>
  );
}

export function CreditsEditor() {
  const [state, action] = useActionState(adjustCreditsAction, undefined);
  return (
    <Panel className="p-6">
      <SectionHeader kicker="Credits" title="Grant or remove credits" />
      <form action={action} className="grid gap-4 sm:grid-cols-2" data-testid="credits-form">
        <Field label="Player (email or id)" htmlFor="credit_user">
          <Input id="credit_user" name="user" required />
        </Field>
        <Field label="Credits (negative removes)" htmlFor="credit_delta">
          <Input id="credit_delta" name="delta" type="number" step="1" required />
        </Field>
        <Field label="Kind" htmlFor="credit_kind">
          <Select id="credit_kind" name="kind" defaultValue="grant">
            <option value="grant">Grant</option>
            <option value="purchase">Purchase</option>
            <option value="adjust">Adjustment</option>
          </Select>
        </Field>
        <Field label="Note" htmlFor="credit_note">
          <Input id="credit_note" name="note" maxLength={200} />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Submit>Apply</Submit>
          <Result state={state} />
        </div>
      </form>
    </Panel>
  );
}

export function PriceEditor() {
  const [state, action] = useActionState(savePriceAction, undefined);
  return (
    <form action={action} className="mt-4 grid gap-3 sm:grid-cols-6" data-testid="price-form">
      <Input name="provider" defaultValue="anthropic" aria-label="Provider" required />
      <Input name="model" placeholder="model id" aria-label="Model" required />
      <Input name="input" type="number" step="0.001" min={0} placeholder="input $/M" aria-label="Input price" required />
      <Input name="output" type="number" step="0.001" min={0} placeholder="output $/M" aria-label="Output price" required />
      <Input name="cacheRead" type="number" step="0.001" min={0} placeholder="cache read $/M" aria-label="Cache read price" required />
      <Input name="cacheWrite" type="number" step="0.001" min={0} placeholder="cache write $/M" aria-label="Cache write price" required />
      <div className="flex items-center gap-3 sm:col-span-6">
        <Submit variant="secondary">Save price</Submit>
        <Result state={state} />
      </div>
    </form>
  );
}
