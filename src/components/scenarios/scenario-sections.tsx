"use client";

import type { CharacterDisplay } from "@/lib/visuals/display";
import { AssetImage } from "@/components/ui/asset-image";
import { assetUrl } from "@/lib/visuals/urls";
import { Plus, Trash2, UserRound, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { ListInput } from "@/components/ui/list-input";
import { Badge, Panel } from "@/components/ui/panel";
import {
  GENRES,
  PACING,
  RELATIONSHIP_TYPES,
  type CastMember,
  type ProtagonistInput,
  type ScenarioInput,
  type WorldFact,
} from "@/lib/data/schemas";
import { cn } from "@/lib/utils/cn";

export type CastOption = {
  id: string;
  name: string;
  occupation: string | null;
  primaryImagePath: string | null;
  defaultRelationshipType: CastMember["relationshipToProtagonist"];
  /** The character's default display settings (sprite size/position, nameplate, theme). */
  display: CharacterDisplay;
};

type SectionProps = {
  value: ScenarioInput;
  set: <K extends keyof ScenarioInput>(key: K, v: ScenarioInput[K]) => void;
  errors: Record<string, string>;
};

function SectionShell({ kicker, title, description, children }: { kicker: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <Panel className="p-6 sm:p-8">
      <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">{kicker}</p>
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      <p className="mb-6 mt-1 max-w-2xl text-sm text-ink-muted">{description}</p>
      {children}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
export function PremiseSection({ value, set, errors }: SectionProps) {
  const toggleGenre = (g: string) =>
    set("genres", value.genres.includes(g) ? value.genres.filter((x) => x !== g) : [...value.genres, g].slice(0, 8));
  return (
    <SectionShell kicker="Step 1" title="Premise" description="What is this story about? Write it the way you'd pitch it to a friend. The AI builds the opening scene from this.">
      <div className="grid gap-5">
        <Field label="Title" htmlFor="sc-title" error={errors.title}>
          <Input id="sc-title" value={value.title} maxLength={120} onChange={(e) => set("title", e.target.value)} placeholder="Secrets of Seiran Academy" />
        </Field>
        <Field label="Story premise" htmlFor="sc-premise" error={errors.premise} hint="Natural language is perfect. Include who you are, where you are, and what's at stake.">
          <Textarea
            id="sc-premise"
            rows={5}
            value={value.premise}
            onChange={(e) => set("premise", e.target.value)}
            placeholder="I am a transfer student at an elite Japanese academy. The student council president is extremely popular, but she has a secret that nobody knows. I am assigned to work with her on a school project."
          />
        </Field>
        <Field label="Short description" htmlFor="sc-desc" hint="Shown on the scenario card.">
          <Input id="sc-desc" value={value.description} maxLength={1000} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Genres · mix as many as you like</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Genres">
            {GENRES.map((g) => {
              const on = value.genres.includes(g);
              return (
                <button
                  key={g}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleGenre(g)}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-sm transition",
                    on ? "border-accent bg-accent text-accent-ink shadow-glow" : "border-line text-ink-muted hover:border-accent hover:text-ink",
                  )}
                >
                  {g}
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Custom genres" htmlFor="sc-custom-genres" hint="Anything not in the list, e.g. Time loop, Court intrigue.">
          <ListInput id="sc-custom-genres" value={value.customGenres} onChange={(v) => set("customGenres", v)} maxItems={5} maxLength={40} />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Narrative tone" htmlFor="sc-tone" hint="e.g. bittersweet, tense, cosy, darkly comic">
            <Input id="sc-tone" value={value.tone} maxLength={300} onChange={(e) => set("tone", e.target.value)} />
          </Field>
          <Field label="Pacing" htmlFor="sc-pacing">
            <Select id="sc-pacing" value={value.pacing} onChange={(e) => set("pacing", e.target.value as ScenarioInput["pacing"])}>
              {PACING.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label} · {p.hint}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
    </SectionShell>
  );
}

// ---------------------------------------------------------------------------
const FACT_CATEGORIES: WorldFact["category"][] = ["location", "rule", "organization", "history", "lore", "item", "other"];

export function WorldSection({ value, set, errors }: SectionProps) {
  const facts = value.worldFacts;
  const updateFact = (i: number, patch: Partial<WorldFact>) => set("worldFacts", facts.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  return (
    <SectionShell kicker="Step 2" title="World" description="Where and when the story happens, and the rules that never bend. Established facts keep the AI consistent.">
      <div className="grid gap-5">
        <Field label="Setting" htmlFor="sc-setting" hint="Place, era and atmosphere.">
          <Textarea id="sc-setting" rows={3} value={value.setting} onChange={(e) => set("setting", e.target.value)} placeholder="Seiran Academy, a prestigious boarding school on a misty island off the coast of Japan, present day." />
        </Field>
        <Field label="World-building" htmlFor="sc-world" hint="Systems, history, factions, magic or technology. Optional for realistic settings.">
          <Textarea id="sc-world" rows={4} value={value.worldBuilding} onChange={(e) => set("worldBuilding", e.target.value)} />
        </Field>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Established facts</p>
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus className="h-4 w-4" />}
              disabled={facts.length >= 50}
              onClick={() => set("worldFacts", [...facts, { category: "location", title: "", content: "" }])}
            >
              Add fact
            </Button>
          </div>
          {errors.worldFacts && <p className="mb-2 text-xs text-danger">{errors.worldFacts}</p>}
          {facts.length === 0 && <p className="text-sm text-ink-faint">Locations, organisations, rules, history. Add any that matter.</p>}
          <div className="space-y-3">
            {facts.map((f, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[140px_1fr_auto]">
                <Select aria-label="Fact category" value={f.category} onChange={(e) => updateFact(i, { category: e.target.value as WorldFact["category"] })} className="h-10">
                  {FACT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c[0].toUpperCase() + c.slice(1)}
                    </option>
                  ))}
                </Select>
                <Input aria-label="Fact title" placeholder="Title, e.g. The rooftop" value={f.title} className={cn("h-10", errors[`worldFacts.${i}.title`] && "border-danger")} onChange={(e) => updateFact(i, { title: e.target.value })} />
                <Button size="sm" variant="ghost" aria-label="Remove fact" onClick={() => set("worldFacts", facts.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
                <Textarea
                  aria-label="Fact details"
                  rows={2}
                  placeholder="Locked after 5 pm. Only the council has a key."
                  value={f.content}
                  onChange={(e) => updateFact(i, { content: e.target.value })}
                  className={cn("min-h-0 sm:col-span-3", errors[`worldFacts.${i}.content`] && "border-danger")}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SectionShell>
  );
}

// ---------------------------------------------------------------------------
export function ProtagonistSection({ value, set, errors, displayName }: SectionProps & { displayName: string }) {
  const p = value.protagonist;
  const setP = (patch: Partial<ProtagonistInput>) => set("protagonist", { ...(p as ProtagonistInput), ...patch });
  const start = (mode: "self" | "fictional") =>
    set("protagonist", {
      mode,
      name: mode === "self" ? displayName : "",
      age: null,
      pronouns: null,
      appearance: "",
      personality: "",
      backstory: "",
      skills: [],
      abilities: [],
      otherDetails: "",
    });

  return (
    <SectionShell kicker="Step 3" title="Protagonist" description="You control the protagonist's words and decisions. The AI will never decide them for you.">
      {!p ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <ModeCard icon={<UserRound className="h-6 w-6" />} title="Play as myself" body={`Characters will know you as ${displayName}. Add as much or as little about yourself as you like.`} onClick={() => start("self")} />
          <ModeCard icon={<Users className="h-6 w-6" />} title="Create a protagonist" body="Design a fictional hero with their own look, backstory, skills and abilities." onClick={() => start("fictional")} />
          {errors.protagonist && <p className="text-sm text-danger sm:col-span-2">{errors.protagonist}</p>}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex rounded-full border border-line p-0.5 text-sm" role="group" aria-label="Protagonist type">
              {(["self", "fictional"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={p.mode === m}
                  onClick={() => setP({ mode: m, name: m === "self" && !p.name ? displayName : p.name })}
                  className={cn("rounded-full px-4 py-1.5 transition", p.mode === m ? "bg-accent text-accent-ink" : "text-ink-muted hover:text-ink")}
                >
                  {m === "self" ? "Myself" : "Fictional protagonist"}
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" icon={<X className="h-4 w-4" />} onClick={() => set("protagonist", null)}>
              Remove
            </Button>
          </div>
          <div className="grid gap-5 sm:grid-cols-3">
            <Field label={p.mode === "self" ? "Display name" : "Name"} htmlFor="pr-name" error={errors["protagonist.name"]} className="sm:col-span-1">
              <Input id="pr-name" value={p.name} maxLength={80} onChange={(e) => setP({ name: e.target.value })} />
            </Field>
            <Field label="Age" htmlFor="pr-age">
              <Input id="pr-age" value={p.age ?? ""} maxLength={40} onChange={(e) => setP({ age: e.target.value })} />
            </Field>
            <Field label="Pronouns" htmlFor="pr-pronouns">
              <Input id="pr-pronouns" value={p.pronouns ?? ""} maxLength={40} placeholder="she/her, he/him, they/them…" onChange={(e) => setP({ pronouns: e.target.value })} />
            </Field>
          </div>
          <Field label="Appearance" htmlFor="pr-appearance" hint="Used when characters describe you, and for artwork.">
            <Textarea id="pr-appearance" rows={3} value={p.appearance} onChange={(e) => setP({ appearance: e.target.value })} />
          </Field>
          <Field label="Personality" htmlFor="pr-personality" hint="How others perceive you at first. Your actual choices are always yours.">
            <Textarea id="pr-personality" rows={2} value={p.personality} onChange={(e) => setP({ personality: e.target.value })} />
          </Field>
          {p.mode === "fictional" && (
            <>
              <Field label="Backstory" htmlFor="pr-backstory">
                <Textarea id="pr-backstory" rows={4} value={p.backstory} onChange={(e) => setP({ backstory: e.target.value })} />
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Skills" htmlFor="pr-skills">
                  <ListInput id="pr-skills" value={p.skills} onChange={(v) => setP({ skills: v })} placeholder="Piano, fencing…" />
                </Field>
                <Field label="Abilities" htmlFor="pr-abilities">
                  <ListInput id="pr-abilities" value={p.abilities} onChange={(v) => setP({ abilities: v })} placeholder="Can see lingering memories…" />
                </Field>
              </div>
            </>
          )}
          <Field label="Other details" htmlFor="pr-other">
            <Textarea id="pr-other" rows={2} value={p.otherDetails} onChange={(e) => setP({ otherDetails: e.target.value })} />
          </Field>
        </div>
      )}
    </SectionShell>
  );
}

function ModeCard({ icon, title, body, onClick }: { icon: React.ReactNode; title: string; body: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-2xl border border-line p-5 text-left transition hover:-translate-y-0.5 hover:border-accent hover:shadow-glow">
      <span className="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">{icon}</span>
      <span className="block font-display text-lg text-ink">{title}</span>
      <span className="mt-1 block text-sm text-ink-muted">{body}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
const ROLES: { value: CastMember["role"]; label: string }[] = [
  { value: "main", label: "Main" },
  { value: "supporting", label: "Supporting" },
  { value: "minor", label: "Minor" },
  { value: "antagonist", label: "Antagonist" },
];

export function CastSection({ value, set, errors, options }: SectionProps & { options: CastOption[] }) {
  const cast = value.cast;
  const byId = new Map(options.map((o) => [o.id, o]));
  const inCast = new Set(cast.map((c) => c.characterId));
  const updateMember = (i: number, patch: Partial<CastMember>) => set("cast", cast.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const add = (o: CastOption) =>
    set("cast", [
      ...cast,
      { characterId: o.id, role: cast.length === 0 ? "main" : "supporting", relationshipToProtagonist: o.defaultRelationshipType, relationshipNotes: "", presentAtStart: true },
    ]);
  const remove = (characterId: string) => {
    set("cast", cast.filter((m) => m.characterId !== characterId));
    set(
      "npcRelationships",
      value.npcRelationships.filter((r) => r.fromCharacterId !== characterId && r.toCharacterId !== characterId),
    );
  };
  const rels = value.npcRelationships;

  return (
    <SectionShell kicker="Step 4" title="Cast" description="Who is in this story, and where do they stand? Every character keeps their own goals, opinions and memories.">
      {errors.cast && <p className="mb-4 text-sm text-danger">{errors.cast}</p>}
      {options.length === 0 ? (
        <p className="text-sm text-ink-muted">
          You don&apos;t have any characters yet.{" "}
          <a href="/characters/new" className="text-accent hover:underline" target="_blank" rel="noreferrer">
            Create one
          </a>{" "}
          (opens in a new tab), then reload this page.
        </p>
      ) : (
        <div className="mb-6 flex flex-wrap gap-2" aria-label="Available characters">
          {options.map((o) => {
            const on = inCast.has(o.id);
            return (
              <button
                key={o.id}
                type="button"
                aria-pressed={on}
                disabled={!on && cast.length >= 12}
                onClick={() => (on ? remove(o.id) : add(o))}
                className={cn(
                  "flex items-center gap-2 rounded-full border py-1 pl-1 pr-3.5 text-sm transition",
                  on ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-accent hover:text-ink",
                )}
              >
                <Avatar option={o} />
                {o.name}
                {on ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-4">
        {cast.map((m, i) => {
          const o = byId.get(m.characterId);
          return (
            <div key={m.characterId} className="rounded-2xl border border-line p-4" data-testid="cast-member">
              <div className="mb-3 flex items-center gap-3">
                {o && <Avatar option={o} size="lg" />}
                <div className="min-w-0 flex-1">
                  <p className="font-display text-lg text-ink">{o?.name ?? "Missing character"}</p>
                  {o?.occupation && <p className="text-xs text-ink-muted">{o.occupation}</p>}
                </div>
                <label className="flex items-center gap-2 text-xs text-ink-muted">
                  <input type="checkbox" checked={m.presentAtStart} onChange={(e) => updateMember(i, { presentAtStart: e.target.checked })} className="accent-[var(--accent)]" />
                  In opening scene
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select aria-label={`${o?.name} role`} value={m.role} onChange={(e) => updateMember(i, { role: e.target.value as CastMember["role"] })}>
                  {ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label} role
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label={`${o?.name} relationship to protagonist`}
                  value={m.relationshipToProtagonist}
                  onChange={(e) => updateMember(i, { relationshipToProtagonist: e.target.value as CastMember["relationshipToProtagonist"] })}
                >
                  {RELATIONSHIP_TYPES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
                <Textarea
                  aria-label={`${o?.name} relationship notes`}
                  rows={2}
                  className="min-h-0 sm:col-span-2"
                  placeholder={m.relationshipToProtagonist === "custom" ? "Describe your relationship…" : "Anything specific about where you stand? (optional)"}
                  value={m.relationshipNotes}
                  onChange={(e) => updateMember(i, { relationshipNotes: e.target.value })}
                />
              </div>
            </div>
          );
        })}
      </div>

      {cast.length >= 2 && (
        <div className="mt-8">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Relationships between characters</p>
              <p className="text-xs text-ink-faint">Friendships, rivalries and history between the cast. Directional: how A sees B.</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => set("npcRelationships", [...rels, { fromCharacterId: cast[0].characterId, toCharacterId: cast[1].characterId, label: "", description: "" }])}
            >
              Add
            </Button>
          </div>
          {errors.npcRelationships && <p className="mb-2 text-xs text-danger">{errors.npcRelationships}</p>}
          <div className="space-y-3">
            {rels.map((r, i) => {
              const upd = (patch: Partial<typeof r>) => set("npcRelationships", rels.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div key={i} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_auto_1fr_auto]">
                  <Select aria-label="From character" value={r.fromCharacterId} onChange={(e) => upd({ fromCharacterId: e.target.value })} className="h-10">
                    {cast.map((m) => (
                      <option key={m.characterId} value={m.characterId}>
                        {byId.get(m.characterId)?.name}
                      </option>
                    ))}
                  </Select>
                  <span className="self-center text-center text-xs text-ink-faint">sees</span>
                  <Select aria-label="To character" value={r.toCharacterId} onChange={(e) => upd({ toCharacterId: e.target.value })} className="h-10">
                    {cast.map((m) => (
                      <option key={m.characterId} value={m.characterId}>
                        {byId.get(m.characterId)?.name}
                      </option>
                    ))}
                  </Select>
                  <Button size="sm" variant="ghost" aria-label="Remove relationship" onClick={() => set("npcRelationships", rels.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                  <Input aria-label="Relationship label" placeholder="as… (e.g. a rival, an older sister)" value={r.label} onChange={(e) => upd({ label: e.target.value })} className="h-10 sm:col-span-2" />
                  <Input aria-label="Relationship details" placeholder="Details (optional)" value={r.description} onChange={(e) => upd({ description: e.target.value })} className="h-10 sm:col-span-2" />
                  {r.fromCharacterId === r.toCharacterId && <p className="text-xs text-danger sm:col-span-4">Pick two different characters.</p>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </SectionShell>
  );
}

function Avatar({ option, size = "sm" }: { option: CastOption; size?: "sm" | "lg" }) {
  const cls = size === "lg" ? "h-12 w-12 text-lg" : "h-7 w-7 text-xs";
  return option.primaryImagePath ? (
    <AssetImage src={assetUrl("character-images", option.primaryImagePath)} alt="" className={cn("shrink-0 rounded-full", cls)} />
  ) : (
    <span className={cn("grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet to-accent font-display text-white", cls)}>{option.name.slice(0, 1)}</span>
  );
}

// ---------------------------------------------------------------------------
export function OpeningSection({ value, set, errors, options }: SectionProps & { options: CastOption[] }) {
  const names = new Map(options.map((o) => [o.id, o.name]));
  const present = value.cast.filter((c) => c.presentAtStart).map((c) => names.get(c.characterId) ?? "?");
  const checks = [
    { ok: Boolean(value.premise || value.openingSituation), label: "Premise or opening situation" },
    { ok: Boolean(value.protagonist?.name), label: "Protagonist" },
    { ok: value.cast.length > 0, label: "At least one character" },
  ];
  return (
    <SectionShell kicker="Step 5" title="Opening" description="The first scene. Where are you, who is there, and what's about to go wrong?">
      <div className="grid gap-5">
        <Field label="Opening situation" htmlFor="sc-opening" error={errors.openingSituation}>
          <Textarea
            id="sc-opening"
            rows={4}
            value={value.openingSituation}
            onChange={(e) => set("openingSituation", e.target.value)}
            placeholder="It's my first morning. The homeroom teacher pairs me with the council president for the culture festival project, in front of the whole class."
          />
        </Field>
        <Field label="Initial conflict" htmlFor="sc-conflict">
          <Textarea id="sc-conflict" rows={3} value={value.initialConflict} onChange={(e) => set("initialConflict", e.target.value)} placeholder="She clearly doesn't want a partner, and someone has been leaving anonymous letters in her shoe locker." />
        </Field>
        <div className="rounded-2xl border border-line p-5">
          <p className="mb-3 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Ready to play?</p>
          <ul className="mb-4 space-y-1.5 text-sm">
            {checks.map((c) => (
              <li key={c.label} className={c.ok ? "text-success" : "text-ink-faint"}>
                {c.ok ? "✓" : "○"} {c.label}
              </li>
            ))}
          </ul>
          {present.length > 0 && <p className="mb-4 text-sm text-ink-muted">In the opening scene: {present.join(", ")}</p>}
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={value.status === "ready"}
              onChange={(e) => set("status", e.target.checked ? "ready" : "draft")}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>
              Mark as ready <Badge tone={value.status === "ready" ? "success" : "default"}>{value.status}</Badge>
            </span>
          </label>
          <p className="mt-2 text-xs text-ink-faint">Drafts can be unfinished. Ready scenarios can be started once gameplay arrives in Phase 3.</p>
        </div>
      </div>
    </SectionShell>
  );
}
