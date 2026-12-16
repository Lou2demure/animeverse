import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Play } from "lucide-react";
import { PhaseNotice } from "@/components/library/cards";
import { ScenarioActions } from "@/components/scenarios/scenario-actions";
import { SceneBackdrop } from "@/components/scene/scene-backdrop";
import { Badge, Panel } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { PACING, RELATIONSHIP_TYPES } from "@/lib/data/schemas";

export const metadata: Metadata = { title: "Scenario" };

export default async function ScenarioPage({ params }: PageProps<"/scenarios/[id]">) {
  const { repo } = await requireSession();
  const { id } = await params;
  const s = await repo.getScenario(id).catch(() => null);
  if (!s) notFound();
  const cast = await Promise.all(s.cast.map(async (m) => ({ m, c: await repo.getCharacter(m.characterId) })));
  const nameOf = new Map(cast.map(({ m, c }) => [m.characterId, c?.name ?? "?"]));

  return (
    <div className="space-y-8">
      <Link href="/scenarios" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Scenarios
      </Link>

      <section className="relative overflow-hidden rounded-3xl border border-line text-white shadow-panel">
        <SceneBackdrop preset="dawn" petals={6} seed={s.title.length} />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
        <div className="relative z-10 flex min-h-[260px] flex-col justify-end gap-3 p-6 sm:p-10">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={s.status === "ready" ? "success" : "default"} className="bg-black/40">
              {s.status}
            </Badge>
            {[...s.genres, ...s.customGenres].map((g) => (
              <Badge key={g} tone="violet" className="bg-black/40">
                {g}
              </Badge>
            ))}
          </div>
          <h1 className="font-display text-3xl font-bold sm:text-5xl">{s.title}</h1>
          {s.description && <p className="max-w-2xl text-white/80">{s.description}</p>}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-12 cursor-not-allowed items-center gap-2 rounded-full bg-accent/40 px-7 text-accent-ink opacity-70" aria-disabled>
            <Play className="h-4 w-4" /> Start story
          </span>
          <span className="text-sm text-ink-muted">Playing arrives in Phase 3.</span>
        </div>
        <ScenarioActions scenarioId={s.id} title={s.title} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Block title="Premise" text={s.premise} />
          <Block title="Opening situation" text={s.openingSituation} />
          <Block title="Initial conflict" text={s.initialConflict} />
          <Block title="Setting" text={s.setting} />
          <Block title="World-building" text={s.worldBuilding} />
          {s.worldFacts.length > 0 && (
            <Panel className="p-6">
              <h2 className="mb-3 font-display text-xl font-semibold">Established facts</h2>
              <ul className="space-y-3 text-sm">
                {s.worldFacts.map((f, i) => (
                  <li key={i}>
                    <span className="text-ink">{f.title}</span> <Badge>{f.category}</Badge>
                    <p className="text-ink-muted">{f.content}</p>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>

        <aside className="space-y-6">
          <Panel className="p-6">
            <h2 className="mb-3 font-display text-xl font-semibold">Protagonist</h2>
            {s.protagonist ? (
              <div className="text-sm">
                <p className="text-ink">
                  {s.protagonist.name} <Badge tone="accent">{s.protagonist.mode === "self" ? "You" : "Fictional"}</Badge>
                </p>
                {s.protagonist.appearance && <p className="mt-2 text-ink-muted">{s.protagonist.appearance}</p>}
              </div>
            ) : (
              <p className="text-sm text-ink-faint">Not set up yet.</p>
            )}
          </Panel>

          <Panel className="p-6">
            <h2 className="mb-3 font-display text-xl font-semibold">Cast</h2>
            {cast.length === 0 && <p className="text-sm text-ink-faint">No characters yet.</p>}
            <ul className="space-y-3">
              {cast.map(({ m, c }) => (
                <li key={m.characterId} className="flex items-center gap-3">
                  {c?.images.find((i) => i.isPrimary) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/files/character-images/${c.images.find((i) => i.isPrimary)!.storagePath}`} alt="" className="h-10 w-10 rounded-full object-cover" />
                  ) : (
                    <span className="grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-violet to-accent font-display text-white">{c?.name.slice(0, 1)}</span>
                  )}
                  <div className="min-w-0 text-sm">
                    <Link href={`/characters/${m.characterId}`} className="text-ink hover:text-accent">
                      {c?.name ?? "Missing character"}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {m.role} · {RELATIONSHIP_TYPES.find((r) => r.value === m.relationshipToProtagonist)?.label}
                      {!m.presentAtStart && " · joins later"}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            {s.npcRelationships.length > 0 && (
              <ul className="mt-4 space-y-1 border-t border-line pt-4 text-xs text-ink-muted">
                {s.npcRelationships.map((r, i) => (
                  <li key={i}>
                    {nameOf.get(r.fromCharacterId)} sees {nameOf.get(r.toCharacterId)} as {r.label || "…"}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel className="p-6 text-sm">
            <p className="text-ink-muted">Tone: <span className="text-ink">{s.tone || "—"}</span></p>
            <p className="mt-1 text-ink-muted">Pacing: <span className="text-ink">{PACING.find((p) => p.value === s.pacing)?.label}</span></p>
          </Panel>
        </aside>
      </div>
      <PhaseNotice phase={3}>Starting this scenario as a playable story is the next phase.</PhaseNotice>
    </div>
  );
}

function Block({ title, text }: { title: string; text: string }) {
  if (!text) return null;
  return (
    <Panel className="p-6">
      <h2 className="mb-2 font-display text-xl font-semibold">{title}</h2>
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink-muted">{text}</p>
    </Panel>
  );
}
