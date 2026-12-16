"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Cloud, Loader2, Save } from "lucide-react";
import { useUnsavedGuard } from "@/components/forms/use-unsaved-guard";
import { Button } from "@/components/ui/button";
import { saveScenarioAction } from "@/lib/scenarios/actions";
import type { ScenarioInput } from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import { VisualsSection, type VisualLibrary } from "./scenario-visuals";
import { CastSection, OpeningSection, PremiseSection, ProtagonistSection, WorldSection, type CastOption } from "./scenario-sections";

const STEPS = [
  { id: "premise", label: "Premise", keys: ["title", "premise", "description", "genres", "customGenres", "tone", "pacing"] },
  { id: "world", label: "World", keys: ["setting", "worldBuilding", "worldFacts"] },
  { id: "protagonist", label: "Protagonist", keys: ["protagonist"] },
  { id: "cast", label: "Cast", keys: ["cast", "npcRelationships"] },
  { id: "visuals", label: "Visuals", keys: ["locations", "illustrationLinks"] },
  { id: "opening", label: "Opening", keys: ["openingSituation", "initialConflict", "status"] },
] as const;
type StepId = (typeof STEPS)[number]["id"];

type SaveState = { kind: "idle" | "saving" | "saved" | "error"; text?: string };

const AUTOSAVE_MS = 2500;

export function ScenarioEditor({
  scenarioId: initialId,
  initial,
  castOptions,
  library,
  displayName,
  initialStep = "premise",
  justSaved = false,
}: {
  scenarioId: string | null;
  initial: ScenarioInput;
  castOptions: CastOption[];
  library: VisualLibrary;
  displayName: string;
  initialStep?: string;
  justSaved?: boolean;
}) {
  const router = useRouter();
  const idRef = useRef(initialId);
  const [scenarioId, setScenarioId] = useState(initialId);
  const [state, setState] = useState(initial);
  const [savedJson, setSavedJson] = useState(() => JSON.stringify(initial));
  const [step, setStep] = useState<StepId>(STEPS.find((x) => x.id === initialStep)?.id ?? "premise");
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
    // A new draft lives at /scenarios/new?draft=…; keep its step in the URL so a reload returns to it.
    const url = new URL(window.location.href);
    if (url.pathname === "/scenarios/new" && url.searchParams.has("draft") && url.searchParams.get("step") !== step) {
      url.searchParams.set("step", step);
      window.history.replaceState(null, "", url);
    }
  }, [step]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [save, setSave] = useState<SaveState>(justSaved ? { kind: "saved", text: "Draft saved" } : { kind: "idle" });
  const inflight = useRef(false);

  const json = useMemo(() => JSON.stringify(state), [state]);
  const dirty = json !== savedJson;
  useUnsavedGuard(dirty);

  const set = useCallback(<K extends keyof ScenarioInput>(key: K, v: ScenarioInput[K]) => {
    setState((s) => ({ ...s, [key]: v }));
  }, []);

  const doSave = useCallback(
    async (opts: { auto: boolean }) => {
      if (inflight.current) return;
      inflight.current = true;
      const snapshot = state;
      const snapshotJson = JSON.stringify(snapshot);
      setSave({ kind: "saving" });
      const res = await saveScenarioAction(idRef.current, snapshot);
      inflight.current = false;
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setSave({ kind: "error", text: res.error });
        if (!opts.auto && res.fieldErrors) {
          const bad = STEPS.find((s) => Object.keys(res.fieldErrors!).some((k) => (s.keys as readonly string[]).includes(k.split(".")[0])));
          if (bad) setStep(bad.id);
        }
        return;
      }
      setErrors({});
      setSavedJson(snapshotJson);
      setSave({ kind: "saved", text: opts.auto ? "Draft saved" : "Saved" });
      idRef.current = res.data.id;
      if (!scenarioId) {
        // Remember the new draft in the URL so a reload reopens it. Stay on
        // /scenarios/new (see that page): navigating to /edit remounts the
        // editor, and on a real database that reload is slow enough to throw
        // away what the user typed, or the step they moved to, meanwhile.
        setScenarioId(res.data.id);
        window.history.replaceState(null, "", `/scenarios/new?draft=${res.data.id}&step=${stepRef.current}`);
      }
    },
    [scenarioId, state],
  );

  // Autosave drafts once they have a title.
  useEffect(() => {
    if (!dirty || state.status !== "draft" || !state.title.trim()) return;
    const t = setTimeout(() => doSave({ auto: true }), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [json, dirty, state.status, state.title, doSave]);

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const stepHasError = (s: (typeof STEPS)[number]) => Object.keys(errors).some((k) => (s.keys as readonly string[]).includes(k.split(".")[0]));
  const advanced = state.builderMode === "advanced";

  const sections = {
    premise: <PremiseSection value={state} set={set} errors={errors} />,
    world: <WorldSection value={state} set={set} errors={errors} />,
    protagonist: <ProtagonistSection value={state} set={set} errors={errors} displayName={displayName} />,
    cast: <CastSection value={state} set={set} errors={errors} options={castOptions} />,
    visuals: <VisualsSection value={state} set={set} errors={errors} options={castOptions} library={library} />,
    opening: <OpeningSection value={state} set={set} errors={errors} options={castOptions} />,
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        {!advanced ? (
          <ol className="flex gap-1 overflow-x-auto rounded-2xl border border-line p-1" aria-label="Builder steps">
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={step === s.id ? "step" : undefined}
                  onClick={() => setStep(s.id)}
                  className={cn(
                    "relative flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm transition",
                    step === s.id ? "bg-accent text-accent-ink" : "text-ink-muted hover:bg-line hover:text-ink",
                  )}
                >
                  <span className="grid h-5 w-5 place-items-center rounded-full border border-current text-[10px]">{i + 1}</span>
                  {s.label}
                  {stepHasError(s) && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger" />}
                </button>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-muted">Advanced mode: every section on one page.</p>
        )}
        <div className="flex rounded-full border border-line p-0.5 text-xs" role="group" aria-label="Builder mode">
          {(["guided", "advanced"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={state.builderMode === m}
              onClick={() => set("builderMode", m)}
              className={cn("rounded-full px-3 py-1 capitalize transition", state.builderMode === m ? "bg-accent-soft text-ink" : "text-ink-muted hover:text-ink")}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {advanced ? <div className="space-y-6">{STEPS.map((s) => <div key={s.id}>{sections[s.id]}</div>)}</div> : sections[step]}

      <div className="sticky bottom-24 z-20 mt-6 lg:bottom-4">
        <div className="vn-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-strong px-4 py-3">
          <div className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
            {save.kind === "saving" && (
              <span className="flex items-center gap-1 text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin" /> Saving…
              </span>
            )}
            {save.kind === "saved" && !dirty && (
              <span className="flex items-center gap-1 text-success">
                {save.text === "Draft saved" ? <Cloud className="h-4 w-4" /> : <Check className="h-4 w-4" />} {save.text}
              </span>
            )}
            {save.kind === "error" && <span className="text-danger">{save.text}</span>}
            {save.kind !== "saving" && save.kind !== "error" && dirty && <span className="text-ink-muted">Unsaved changes</span>}
          </div>
          <div className="flex gap-2">
            {!advanced && stepIndex > 0 && (
              <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(STEPS[stepIndex - 1].id)}>
                Back
              </Button>
            )}
            {!advanced && stepIndex < STEPS.length - 1 && (
              <Button variant="secondary" size="sm" onClick={() => setStep(STEPS[stepIndex + 1].id)}>
                Next <ArrowRight className="h-4 w-4" />
              </Button>
            )}
            {scenarioId && !dirty && (
              <Button variant="ghost" size="sm" onClick={() => router.push(`/scenarios/${scenarioId}`)}>
                Done
              </Button>
            )}
            <Button size="sm" disabled={save.kind === "saving" || (!dirty && Boolean(scenarioId))} icon={<Save className="h-4 w-4" />} onClick={() => doSave({ auto: false })}>
              {state.status === "ready" ? "Save" : "Save draft"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
