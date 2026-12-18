"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ImagePlus, Save } from "lucide-react";
import { BoundField } from "@/components/forms/bound-field";
import { useUnsavedGuard } from "@/components/forms/use-unsaved-guard";
import { Button, ButtonLink } from "@/components/ui/button";
import { Badge, Panel } from "@/components/ui/panel";
import { saveCharacterAction } from "@/lib/characters/actions";
import { RELATIONSHIP_TYPES, type CharacterImage, type CharacterInput, type VisualTraits } from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import { CHARACTER_SECTIONS, describeErrors, errorForField, getPath, setPath } from "./character-fields";
import { CharacterArt } from "@/components/assets/character-art";
import { AssetImage } from "@/components/ui/asset-image";
import { thumbUrl } from "@/lib/visuals/urls";
import { VisualTraitsEditor } from "./visual-traits-editor";
import { CharacterDisplayEditor, type PreviewBackground } from "./character-display-editor";
import { CharacterVoiceLibrary } from "./character-voice-library";
import type { AudioAsset } from "@/lib/audio/schemas";

type Tab = (typeof CHARACTER_SECTIONS)[number]["id"] | "references" | "display" | "voice";

export function CharacterEditor({
  characterId,
  initial,
  images = [],
  otherCharacters = [],
  backgrounds = [],
  voiceClips = [],
  initialTab = "basics",
}: {
  characterId: string | null;
  initial: CharacterInput;
  images?: CharacterImage[];
  otherCharacters?: { id: string; name: string }[];
  /** The user's backgrounds, for the display settings preview. */
  backgrounds?: PreviewBackground[];
  /** This character's voice clips; null when the voice database update isn't applied yet. */
  voiceClips?: AudioAsset[] | null;
  initialTab?: Tab;
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [advanced, setAdvanced] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [focusRequest, setFocusRequest] = useState(0);
  const formRef = useRef<HTMLDivElement>(null);

  // After a failed save, bring the first highlighted field into view.
  useEffect(() => {
    if (!focusRequest) return;
    const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.focus({ preventScroll: true });
  }, [focusRequest]);

  const dirty = useMemo(() => JSON.stringify(state) !== JSON.stringify(saved), [state, saved]);
  useUnsavedGuard(dirty);

  const update = (path: string, value: unknown) => {
    setState((s) => setPath(s, path, value));
    setMessage(null);
  };

  const tabErrors = (id: Tab) => tabErrorsFor(id, errors);

  function save(next?: Tab) {
    startTransition(async () => {
      const res = await saveCharacterAction(characterId, state);
      if (!res.ok) {
        setErrors(res.fieldErrors ?? {});
        setMessage({ tone: "error", text: res.fieldErrors ? describeErrors(res.fieldErrors) : res.error });
        const firstBad = (["basics", "personality", "background", "behavior", "relationship", "references", "display"] as Tab[]).find((t) =>
          res.fieldErrors ? tabErrorsFor(t, res.fieldErrors) : false,
        );
        if (firstBad) setTab(firstBad);
        setFocusRequest((n) => n + 1);
        return;
      }
      setErrors({});
      setSaved(state);
      setMessage({ tone: "ok", text: "Saved" });
      if (!characterId) {
        router.replace(`/characters/${res.data.id}/edit?tab=${next ?? "references"}`);
      } else {
        router.refresh();
      }
    });
  }

  const section = CHARACTER_SECTIONS.find((s) => s.id === tab);
  const relLabel = RELATIONSHIP_TYPES.find((r) => r.value === state.defaultRelationship.type)?.label;
  const primary = images.find((i) => i.isPrimary);

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
      <div className="min-w-0" ref={formRef}>
        {/* tabs */}
        <div className="mb-6 flex items-center justify-between gap-4">
          <div role="tablist" aria-label="Character sections" className="flex gap-1 overflow-x-auto rounded-2xl border border-line p-1">
            {[...CHARACTER_SECTIONS.map((s) => ({ id: s.id as Tab, title: s.title })), { id: "references" as Tab, title: "Artwork" }, { id: "display" as Tab, title: "Display" }, { id: "voice" as Tab, title: "Voice" }].map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "relative shrink-0 rounded-xl px-3.5 py-2 text-sm transition",
                  tab === t.id ? "bg-accent text-accent-ink" : "text-ink-muted hover:bg-line hover:text-ink",
                )}
              >
                {t.title}
                {tabErrors(t.id) && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger" aria-label="has errors" />}
              </button>
            ))}
          </div>
        </div>

        {section && (
          <Panel className="p-6 sm:p-8" role="tabpanel">
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">{section.kicker}</p>
                <h2 className="font-display text-2xl font-semibold">{section.title}</h2>
                <p className="mt-1 max-w-xl text-sm text-ink-muted">{section.description}</p>
              </div>
              <ModeSwitch advanced={advanced} onChange={setAdvanced} />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              {section.fields
                .filter((f) => advanced || !f.advanced || hasValue(getPath(state, f.path)) || errorForField(f.path, errors))
                .map((f) => (
                  <BoundField
                    key={f.path}
                    def={f}
                    value={getPath(state, f.path)}
                    onChange={(v) => {
                      update(f.path, v);
                      if (errorForField(f.path, errors)) setErrors((e) => clearFieldErrors(e, f.path));
                    }}
                    error={errorForField(f.path, errors)}
                  />
                ))}
            </div>
            {!advanced && section.fields.some((f) => f.advanced && !hasValue(getPath(state, f.path))) && (
              <button type="button" className="mt-5 text-sm text-accent hover:underline" onClick={() => setAdvanced(true)}>
                Show {section.fields.filter((f) => f.advanced && !hasValue(getPath(state, f.path))).length} more detailed fields
              </button>
            )}
          </Panel>
        )}

        {tab === "references" && (
          <div className="space-y-6">
            {characterId ? (
              <Panel className="p-6 sm:p-8">
                <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">Artwork</p>
                <h2 className="mb-4 font-display text-2xl font-semibold">Character art</h2>
                <CharacterArt
                  characterId={characterId}
                  characterName={state.name}
                  images={images}
                  otherCharacters={otherCharacters}
                  onApplyTraits={(t: VisualTraits) => update("extractedVisualTraits", t)}
                />
              </Panel>
            ) : (
              <Panel className="p-8 text-center">
                <ImagePlus className="mx-auto mb-3 h-8 w-8 text-accent" />
                <p className="font-display text-lg">Save your character to add artwork</p>
                <p className="mt-1 text-sm text-ink-muted">Images are stored privately with the character.</p>
                <Button className="mt-5" onClick={() => save("references")} disabled={pending || !state.name.trim()}>
                  Save and add images
                </Button>
                {!state.name.trim() && <p className="mt-2 text-xs text-ink-faint">Give them a name first (Basics).</p>}
              </Panel>
            )}
            <VisualTraitsEditor value={state.extractedVisualTraits} onChange={(v) => update("extractedVisualTraits", v)} />
          </div>
        )}

        {tab === "display" && (
          <CharacterDisplayEditor
            name={state.name}
            value={state.display}
            onChange={(v) => update("display", v)}
            images={images}
            backgrounds={backgrounds}
          />
        )}

        {tab === "voice" &&
          (!characterId ? (
            <Panel className="p-8 text-center">
              <p className="font-display text-lg">Save your character to add voice clips</p>
              <Button className="mt-5" onClick={() => save("voice")} disabled={pending || !state.name.trim()}>
                Save and add voice clips
              </Button>
            </Panel>
          ) : voiceClips === null ? (
            <Panel className="p-8 text-center text-sm text-ink-muted">Character voices need a database update (migration 0024) before clips can be added.</Panel>
          ) : (
            <CharacterVoiceLibrary characterId={characterId} characterName={state.name} initialClips={voiceClips} />
          ))}

        {/* save bar */}
        <div className="sticky bottom-24 z-20 mt-6 lg:bottom-4">
          <div className="vn-panel flex items-center justify-between gap-3 rounded-2xl bg-surface-strong px-4 py-3">
            <div className="text-sm" role="status" aria-live="polite">
              {message?.tone === "error" && <span className="text-danger">{message.text}</span>}
              {message?.tone === "ok" && !dirty && (
                <span className="flex items-center gap-1 text-success">
                  <Check className="h-4 w-4" /> Saved
                </span>
              )}
              {dirty && !message && <span className="text-ink-muted">Unsaved changes</span>}
            </div>
            <div className="flex gap-2">
              {characterId && (
                <ButtonLink href={`/characters/${characterId}`} variant="ghost" size="sm">
                  View profile
                </ButtonLink>
              )}
              <Button onClick={() => save()} disabled={pending || (!dirty && Boolean(characterId))} icon={<Save className="h-4 w-4" />}>
                {pending ? "Saving…" : characterId ? "Save changes" : "Create character"}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* live preview */}
      <aside className="hidden lg:block">
        <div className="sticky top-10 space-y-3">
          <p className="text-[11px] uppercase tracking-[0.25em] text-ink-faint">Card preview</p>
          <Panel className="overflow-hidden">
            <div className="relative aspect-[3/4] bg-gradient-to-b from-violet/30 to-accent/20">
              {primary ? (
                <AssetImage src={thumbUrl("character-images", primary)} alt="" className="h-full w-full" />
              ) : (
                <span className="absolute inset-0 grid place-items-center font-display text-6xl text-white/60">{state.name.slice(0, 1) || "?"}</span>
              )}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-4 pt-12 text-white">
                <p className="font-display text-xl font-semibold">{state.name || "Unnamed"}</p>
                {state.occupation && <p className="text-xs text-white/75">{state.occupation}</p>}
              </div>
            </div>
            <div className="space-y-3 p-4">
              {state.tagline && <p className="text-sm text-ink-muted">{state.tagline}</p>}
              {state.personality.traits.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {state.personality.traits.slice(0, 6).map((t) => (
                    <Badge key={t} tone="violet">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
              <p className="text-xs text-ink-faint">Starts as: {relLabel}</p>
            </div>
          </Panel>
        </div>
      </aside>
    </div>
  );
}

function tabErrorsFor(tab: Tab, errs: Record<string, string>) {
  const keys = Object.keys(errs);
  if (tab === "references") return keys.some((k) => k.startsWith("extractedVisualTraits"));
  if (tab === "display") return keys.some((k) => k.startsWith("display"));
  if (tab === "voice") return false;
  const s = CHARACTER_SECTIONS.find((x) => x.id === tab)!;
  return s.fields.some((f) => keys.some((k) => k === f.path || k.startsWith(`${f.path}.`)));
}

function clearFieldErrors(errs: Record<string, string>, path: string) {
  return Object.fromEntries(Object.entries(errs).filter(([k]) => k !== path && !k.startsWith(`${path}.`)));
}

function hasValue(v: unknown) {
  if (Array.isArray(v)) return v.length > 0;
  return typeof v === "string" ? v.trim().length > 0 : v != null;
}

function ModeSwitch({ advanced, onChange }: { advanced: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex rounded-full border border-line p-0.5 text-xs" role="group" aria-label="Detail level">
      {[
        { v: false, label: "Guided" },
        { v: true, label: "Advanced" },
      ].map((o) => (
        <button
          key={o.label}
          type="button"
          aria-pressed={advanced === o.v}
          onClick={() => onChange(o.v)}
          className={cn("rounded-full px-3 py-1 transition", advanced === o.v ? "bg-accent-soft text-ink" : "text-ink-muted hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
