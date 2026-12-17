"use client";

import { EMPTY_LOCATION_AUDIO, type AudioAsset, type LocationAudio } from "@/lib/audio/schemas";
import { LocationAudioEditor } from "@/components/audio/location-audio-editor";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ImagePlus, MapPin, Plus, Sparkles, Trash2 } from "lucide-react";
import { VisualStage } from "@/components/scene/visual-stage";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, Toggle } from "@/components/ui/field";
import { Badge, Panel } from "@/components/ui/panel";
import {
  ILLUSTRATION_TRIGGERS,
  STANDARD_EXPRESSIONS,
  assetKeyLabel,
  type Background,
  type CharacterImage,
  type Illustration,
  type IllustrationLink,
  type ScenarioInput,
  type ScenarioLocation,
} from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";
import { buildVisualCatalog, characterVocabulary, type VisualCatalog } from "@/lib/visuals/catalog";
import { ThemePicker } from "@/components/scene/sprite-controls";
import { StageFrame } from "@/components/scene/stage-frame";
import { SceneDisplayEditor } from "./scene-display-editor";
import { resolveStage, type MatchQuality } from "@/lib/visuals/resolve";
import { assetUrl, thumbUrl } from "@/lib/visuals/urls";
import type { CastOption } from "./scenario-sections";

export type VisualLibrary = {
  backgrounds: Background[];
  illustrations: Illustration[];
  characterImages: Record<string, CharacterImage[]>;
  /** The audio library (null: not available yet, e.g. before the audio migration). */
  audio?: AudioAsset[] | null;
};

type Props = {
  value: ScenarioInput;
  set: <K extends keyof ScenarioInput>(key: K, v: ScenarioInput[K]) => void;
  errors: Record<string, string>;
  options: CastOption[];
  library: VisualLibrary;
};

/**
 * Scenario visuals: where scenes take place (each location shows one of the
 * user's uploaded backgrounds), which illustrations appear at which story
 * moments, and a live preview of how the stage resolves uploaded art.
 */
export function VisualsSection(props: Props) {
  const { value, options } = props;
  // Sounds uploaded from this editor join the library without reloading the page (which would lose unsaved edits).
  const [addedAudio, setAddedAudio] = useState<AudioAsset[]>([]);
  const library = useMemo(
    () => (props.library.audio === undefined && !addedAudio.length ? props.library : { ...props.library, audio: mergeAudio(props.library.audio ?? [], addedAudio) }),
    [props.library, addedAudio],
  );
  const catalog = useMemo(
    () =>
      buildVisualCatalog({
        scenario: value,
        characters: options.map((o) => ({ id: o.id, name: o.name, images: library.characterImages[o.id] ?? [], display: o.display })),
        backgrounds: library.backgrounds,
        illustrations: library.illustrations,
      }),
    [value, options, library],
  );
  return (
    <div className="space-y-6">
      <LocationsPanel {...props} library={library} catalog={catalog} onAudioUploaded={(a) => setAddedAudio((list) => [a, ...list])} />
      <DialogueThemePanel {...props} catalog={catalog} />
      <IllustrationsPanel {...props} />
      <StagePreview {...props} catalog={catalog} />
    </div>
  );
}

type WithCatalog = Props & { catalog: VisualCatalog };

// ---------------------------------------------------------------------------
function DialogueThemePanel({ value, set, catalog }: WithCatalog) {
  const first = catalog.characters[0];
  const theme = value.dialogueTheme;
  const bg = catalog.backgrounds.find((b) => b.id === (catalog.locations.find((l) => l.isDefault) ?? catalog.locations[0])?.backgroundId);
  return (
    <Shell
      kicker="Visuals"
      title="Dialogue box"
      description="The look of the dialogue box and choices in this story. Characters with their own theme (Character → Display) keep it when they speak."
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <StageFrame
          background={bg?.src ?? null}
          sprites={[]}
          speaker={first?.name ?? "Narrator"}
          nameColor={first?.nameColor}
          theme={theme}
          line="Every line of the story appears in this box, with the choices underneath."
        />
        <ThemePicker value={theme} onChange={(t) => set("dialogueTheme", t)} inheritLabel="App default (Sakura)" />
      </div>
    </Shell>
  );
}

function Shell({ kicker, title, description, children }: { kicker: string; title: string; description: React.ReactNode; children: React.ReactNode }) {
  return (
    <Panel className="p-6 sm:p-8">
      <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">{kicker}</p>
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      <div className="mb-6 mt-1 max-w-2xl text-sm text-ink-muted">{description}</div>
      {children}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
function mergeAudio(base: AudioAsset[], added: AudioAsset[]) {
  const seen = new Set(base.map((a) => a.id));
  return [...added.filter((a) => !seen.has(a.id)), ...base];
}

function LocationsPanel({ value, set, errors, library, catalog, onAudioUploaded }: WithCatalog & { onAudioUploaded: (a: AudioAsset) => void }) {
  const update = (i: number, patch: Partial<ScenarioLocation>) =>
    set(
      "locations",
      value.locations.map((l, j) => (j === i ? { ...l, ...patch } : patch.isDefault ? { ...l, isDefault: false } : l)),
    );

  return (
    <Shell
      kicker="Visuals"
      title="Locations"
      description={
        <>
          Places the story can visit. Give each one a background from your{" "}
          <Link href="/assets?tab=backgrounds" className="text-accent hover:underline">
            asset library
          </Link>
          . Locations without a background use the closest match by name, then the default location.
        </>
      }
    >
      {errors.locations && (
        <p className="mb-3 text-sm text-danger" role="alert">
          {errors.locations}
        </p>
      )}
      {library.backgrounds.length === 0 && (
        <p className="mb-4 rounded-xl bg-violet/10 p-3 text-sm text-ink-muted">
          You haven&apos;t uploaded any backgrounds yet.{" "}
          <Link href="/assets?tab=backgrounds" className="text-accent hover:underline">
            Upload some in Assets
          </Link>{" "}
          and they&apos;ll appear here. Until then, scenes use a built-in sky.
        </p>
      )}
      <div className="space-y-4">
        {value.locations.map((loc, i) => {
          const bg = library.backgrounds.find((b) => b.id === loc.backgroundId);
          return (
            <div key={loc.id} className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-[180px_minmax(0,1fr)]" data-testid="location-row">
              <div className="relative aspect-video overflow-hidden rounded-xl border border-line bg-black/30">
                {bg ? (
                  <AssetImage src={thumbUrl("scene-assets", bg)} alt={bg.name} className="h-full w-full" />
                ) : (
                  <div className="grid h-full place-items-center text-ink-faint">
                    <MapPin className="h-6 w-6" />
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input aria-label="Location name" value={loc.name} maxLength={80} placeholder="e.g. School rooftop" onChange={(e) => update(i, { name: e.target.value })} />
                  <Select aria-label="Background" value={loc.backgroundId ?? ""} onChange={(e) => update(i, { backgroundId: e.target.value || null })}>
                    <option value="">No background (automatic)</option>
                    {library.backgrounds.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <Textarea
                  aria-label="Location description"
                  rows={2}
                  maxLength={1000}
                  className="min-h-0 text-sm"
                  value={loc.description}
                  placeholder="What's it like? Helps the storyteller describe it."
                  onChange={(e) => update(i, { description: e.target.value })}
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-sm text-ink-muted">
                    <input
                      type="radio"
                      name="default-location"
                      checked={loc.isDefault}
                      onChange={() => update(i, { isDefault: true })}
                      className="accent-[var(--accent)]"
                    />
                    Default location
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    className="text-danger hover:bg-danger/10 hover:text-danger"
                    onClick={() => {
                      set("locations", value.locations.filter((_, j) => j !== i));
                      // Triggers tied to this location become "any location".
                      if (value.illustrationLinks.some((l) => l.locationId === loc.id)) {
                        set("illustrationLinks", value.illustrationLinks.map((l) => (l.locationId === loc.id ? { ...l, locationId: null } : l)));
                      }
                    }}
                    aria-label={`Remove ${loc.name || "location"}`}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              {library.audio !== undefined && (
                <details className="group md:col-span-2" data-testid="scene-audio-toggle">
                  <summary className="cursor-pointer list-none text-sm text-accent hover:underline">
                    <span className="group-open:hidden">▸</span>
                    <span className="hidden group-open:inline">▾</span> Music and sound in this scene
                    <span className="ml-2 text-xs text-ink-faint">({describeLocationAudio(loc.audio ?? EMPTY_LOCATION_AUDIO, library.audio ?? [])})</span>
                  </summary>
                  <div className="mt-4">
                    {library.audio === null ? (
                      <p className="text-sm text-ink-muted">Scene audio needs a database update (migration 0023) before it can be used.</p>
                    ) : (
                      <LocationAudioEditor
                        locationName={loc.name}
                        value={loc.audio ?? EMPTY_LOCATION_AUDIO}
                        onChange={(audio) => update(i, { audio })}
                        library={library.audio ?? []}
                        onUploaded={onAudioUploaded}
                      />
                    )}
                  </div>
                </details>
              )}
              {catalog.characters.length > 0 && (
                <details className="group md:col-span-2" data-testid="scene-display-toggle">
                  <summary className="cursor-pointer list-none text-sm text-accent hover:underline">
                    <span className="group-open:hidden">▸</span>
                    <span className="hidden group-open:inline">▾</span> Character positions in this scene
                    {Object.keys(loc.characterDisplay).length > 0 && (
                      <span className="ml-2 text-xs text-ink-faint">({Object.keys(loc.characterDisplay).length} customised)</span>
                    )}
                  </summary>
                  <div className="mt-4">
                    <SceneDisplayEditor
                      locationName={loc.name}
                      value={loc.characterDisplay}
                      onChange={(cd) => update(i, { characterDisplay: cd })}
                      characters={catalog.characters}
                      background={bg ? assetUrl("scene-assets", bg.storagePath) : null}
                      theme={value.dialogueTheme}
                    />
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="mt-4"
        icon={<Plus className="h-4 w-4" />}
        disabled={value.locations.length >= 30}
        onClick={() =>
          set("locations", [
            ...value.locations,
            { id: crypto.randomUUID(), name: "", description: "", backgroundId: null, isDefault: value.locations.length === 0, characterDisplay: {}, audio: EMPTY_LOCATION_AUDIO },
          ])
        }
      >
        Add location
      </Button>
    </Shell>
  );
}

function describeLocationAudio(a: LocationAudio, library: AudioAsset[]): string {
  const name = (id: string | null) => library.find((x) => x.id === id)?.name ?? "deleted sound";
  const music = a.music.mode === "track" ? (a.music.assetId ? `♪ ${name(a.music.assetId)}` : "music not chosen") : a.music.mode === "silence" ? "no music" : "keeps previous music";
  return a.ambience.length ? `${music} · ${a.ambience.length} environmental sound${a.ambience.length === 1 ? "" : "s"}` : music;
}

// ---------------------------------------------------------------------------
function IllustrationsPanel({ value, set, errors, options, library }: Props) {
  const cast = options.filter((o) => value.cast.some((m) => m.characterId === o.id));
  const update = (i: number, patch: Partial<IllustrationLink>) =>
    set("illustrationLinks", value.illustrationLinks.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const locIds = new Set(value.locations.map((l) => l.id));

  return (
    <Shell
      kicker="Visuals"
      title="Cinematic illustrations"
      description="Special artwork shown full-screen when something important happens. The storyteller only shows one when its condition is met."
    >
      {errors.illustrationLinks && (
        <p className="mb-3 text-sm text-danger" role="alert">
          {errors.illustrationLinks}
        </p>
      )}
      {library.illustrations.length === 0 ? (
        <p className="rounded-xl bg-violet/10 p-3 text-sm text-ink-muted">
          No illustrations uploaded yet.{" "}
          <Link href="/assets?tab=illustrations" className="text-accent hover:underline">
            Upload some in Assets
          </Link>{" "}
          to link them to story moments. They&apos;re optional.
        </p>
      ) : (
        <>
          <div className="space-y-4">
            {value.illustrationLinks.map((link, i) => {
              const ill = library.illustrations.find((x) => x.id === link.illustrationId);
              return (
                <div key={i} className="grid gap-3 rounded-2xl border border-line p-4 md:grid-cols-[180px_minmax(0,1fr)]" data-testid="illustration-link">
                  <div className="relative aspect-video overflow-hidden rounded-xl border border-line bg-black/30">
                    {ill ? <AssetImage src={thumbUrl("scene-assets", ill)} alt={ill.name} className="h-full w-full" /> : <div className="grid h-full place-items-center text-ink-faint"><ImagePlus className="h-6 w-6" /></div>}
                  </div>
                  <div className="space-y-2">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Select aria-label="Illustration" value={link.illustrationId} onChange={(e) => update(i, { illustrationId: e.target.value })}>
                        {library.illustrations.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </Select>
                      <Select aria-label="Trigger" value={link.trigger} onChange={(e) => update(i, { trigger: e.target.value as IllustrationLink["trigger"] })}>
                        {ILLUSTRATION_TRIGGERS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Textarea
                      aria-label="When should it appear?"
                      rows={2}
                      maxLength={1000}
                      className="min-h-0 text-sm"
                      value={link.condition}
                      placeholder="When should it appear? e.g. Hikari confesses on the rooftop"
                      onChange={(e) => update(i, { condition: e.target.value })}
                    />
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        aria-label="From chapter"
                        type="number"
                        min={1}
                        max={999}
                        placeholder="Any chapter"
                        value={link.chapter ?? ""}
                        onChange={(e) => update(i, { chapter: e.target.value ? Math.max(1, Math.min(999, Number(e.target.value))) : null })}
                      />
                      <Select aria-label="At location" value={link.locationId && locIds.has(link.locationId) ? link.locationId : ""} onChange={(e) => update(i, { locationId: e.target.value || null })}>
                        <option value="">Any location</option>
                        {value.locations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name || "Unnamed location"}
                          </option>
                        ))}
                      </Select>
                      <Toggle label="Only once" className="items-center" checked={link.playOnce} onChange={(e) => update(i, { playOnce: e.target.checked })} />
                    </div>
                    {cast.length > 0 && (
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Characters involved">
                        {cast.map((c) => {
                          const on = link.characterIds.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => update(i, { characterIds: on ? link.characterIds.filter((x) => x !== c.id) : [...link.characterIds, c.id].slice(0, 6) })}
                              className={cn("rounded-full border px-3 py-1 text-xs transition", on ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-accent")}
                            >
                              {c.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        className="text-danger hover:bg-danger/10 hover:text-danger"
                        onClick={() => set("illustrationLinks", value.illustrationLinks.filter((_, j) => j !== i))}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="mt-4"
            icon={<Plus className="h-4 w-4" />}
            disabled={value.illustrationLinks.length >= 40}
            onClick={() =>
              set("illustrationLinks", [
                ...value.illustrationLinks,
                { illustrationId: library.illustrations[0].id, trigger: "story_event", condition: "", characterIds: [], chapter: null, locationId: null, playOnce: true },
              ])
            }
          >
            Link an illustration
          </Button>
        </>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------------------
const MATCH_TEXT: Record<MatchQuality, string> = {
  exact: "exact match",
  closest: "closest match",
  neutral: "using neutral",
  portrait: "using main portrait",
  any: "using another image",
  none: "no art yet (name plate)",
};

function StagePreview({ catalog }: WithCatalog) {
  const [locationRef, setLocationRef] = useState("");
  const [onStage, setOnStage] = useState<{ ref: string; expression: string }[]>([]);
  const [illustration, setIllustration] = useState("");

  // Drop characters that left the cast.
  const valid = onStage.filter((s) => catalog.characters.some((c) => c.ref === s.ref));
  const stage = resolveStage(
    {
      location: locationRef || null,
      characters: valid.map((s) => ({ character: s.ref, expression: s.expression || null })),
      illustration: illustration || null,
    },
    catalog,
  );

  return (
    <Shell
      kicker="Visuals"
      title="Stage preview"
      description="Try a scene to see which of your images the story would show, including the fallbacks when an expression or background is missing."
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <VisualStage key={stage.illustration?.id ?? "none"} stage={stage} />
        <div className="space-y-4">
          <Field label="Location" htmlFor="preview-location">
            <Select id="preview-location" value={locationRef} onChange={(e) => setLocationRef(e.target.value)}>
              <option value="">Default</option>
              {catalog.locations.map((l) => (
                <option key={l.ref} value={l.ref}>
                  {l.name || "Unnamed location"}
                </option>
              ))}
            </Select>
          </Field>
          {catalog.characters.length === 0 ? (
            <p className="text-sm text-ink-faint">Add characters to the cast to preview them.</p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">On stage (up to 4)</legend>
              {catalog.characters.map((c) => {
                const entry = valid.find((s) => s.ref === c.ref);
                const vocab = characterVocabulary(c.images);
                const expressions = [...new Set([...STANDARD_EXPRESSIONS, ...vocab.expressions])];
                const resolved = stage.characters.find((x) => x.characterId === c.id);
                return (
                  <div key={c.ref} className="rounded-xl border border-line p-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={!!entry}
                        disabled={!entry && valid.length >= 4}
                        onChange={(e) => setOnStage(e.target.checked ? [...valid, { ref: c.ref, expression: "neutral" }] : valid.filter((s) => s.ref !== c.ref))}
                        className="accent-[var(--accent)]"
                      />
                      {c.name}
                    </label>
                    {entry && (
                      <>
                        <Select
                          aria-label={`${c.name} expression`}
                          value={entry.expression}
                          className="mt-2 h-9 text-xs"
                          onChange={(e) => setOnStage(valid.map((s) => (s.ref === c.ref ? { ...s, expression: e.target.value } : s)))}
                        >
                          {expressions.map((x) => (
                            <option key={x} value={x}>
                              {assetKeyLabel(x)}
                              {vocab.expressions.includes(x) ? "" : " (not uploaded)"}
                            </option>
                          ))}
                        </Select>
                        {resolved && (
                          <p className="mt-1 text-xs text-ink-faint" data-testid="match-note">
                            {MATCH_TEXT[resolved.match]}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}
          {catalog.illustrations.length > 0 && (
            <Field label="Show illustration" htmlFor="preview-illustration">
              <Select id="preview-illustration" value={illustration} onChange={(e) => setIllustration(e.target.value)}>
                <option value="">None</option>
                {catalog.illustrations.map((i) => (
                  <option key={i.ref} value={i.ref}>
                    {i.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <p className="flex items-center gap-1.5 text-xs text-ink-faint">
            <Sparkles className="h-3.5 w-3.5" />
            Background:{" "}
            <Badge className="text-[10px]">
              {stage.background.fallback === "none"
                ? stage.background.name
                : stage.background.fallback === "gradient"
                  ? "built-in sky"
                  : `${stage.background.name} (fallback)`}
            </Badge>
          </p>
        </div>
      </div>
    </Shell>
  );
}
