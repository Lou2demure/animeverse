import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { StartStoryButton } from "@/components/play/start-story-button";
import { ScenarioActions } from "@/components/scenarios/scenario-actions";
import { SceneBackdrop } from "@/components/scene/scene-backdrop";
import { Badge, Panel } from "@/components/ui/panel";
import { AssetImage } from "@/components/ui/asset-image";
import { assetUrl, thumbUrl } from "@/lib/visuals/urls";
import { requireSession } from "@/lib/auth/session";
import { PACING, RELATIONSHIP_TYPES } from "@/lib/data/schemas";
import { ENDING_KINDS, ENDING_LABEL, ENDING_TONE } from "@/lib/story/types";

/** Story and image-description AI calls run as server actions on this page; give them room on Vercel. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Scenario" };

export default async function ScenarioPage({ params }: PageProps<"/scenarios/[id]">) {
  const { repo } = await requireSession();
  const { id } = await params;
  const s = await repo.getScenario(id).catch(() => null);
  if (!s) notFound();
  const cast = await Promise.all(s.cast.map(async (m) => ({ m, c: await repo.getCharacter(m.characterId) })));
  const nameOf = new Map(cast.map(({ m, c }) => [m.characterId, c?.name ?? "?"]));
  const backgrounds = s.locations.length ? await repo.listLibraryAssets("background") : [];
  const bgOf = new Map(backgrounds.map((b) => [b.id, b]));
  const defaultLoc = s.locations.find((l) => l.isDefault) ?? s.locations[0];
  const heroBg = defaultLoc?.backgroundId ? bgOf.get(defaultLoc.backgroundId) : undefined;
  const stories = (await repo.listSessions()).filter((x) => x.scenarioId === s.id);
  const endings = stories.filter((x) => x.ending);
  const kindsFound = new Set(endings.map((x) => x.ending!.kind));

  return (
    <div className="space-y-8">
      <Link href="/scenarios" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Scenarios
      </Link>

      <section className="relative overflow-hidden rounded-3xl border border-line text-white shadow-panel">
        <SceneBackdrop preset="dawn" petals={6} seed={s.title.length} />
        {heroBg && <AssetImage src={assetUrl("scene-assets", heroBg.storagePath)} alt="" loading="eager" className="absolute inset-0 h-full w-full" fallback={<span />} />}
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
          {s.status === "ready" && s.protagonist && s.cast.length > 0 ? (
            <StartStoryButton scenarioId={s.id} />
          ) : (
            <span className="text-sm text-ink-muted" data-testid="start-blocked">
              {s.status !== "ready"
                ? "Mark this scenario ready (last step of the editor) to start a story."
                : !s.protagonist
                  ? "Add a protagonist to start a story."
                  : "Add at least one character to the cast to start a story."}
            </span>
          )}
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
          {stories.length > 0 && (
            <Panel className="p-6" data-testid="scenario-endings">
              <h2 className="mb-1 font-display text-xl font-semibold">Endings you&rsquo;ve found</h2>
              <p className="mb-3 text-xs text-ink-muted">
                {kindsFound.size} of {ENDING_KINDS.length} kinds of ending · {stories.length} playthrough{stories.length === 1 ? "" : "s"}
              </p>
              {endings.length ? (
                <ul className="space-y-2">
                  {endings.map((x) => (
                    <li key={x.id} className="text-sm">
                      <Link href={`/play/${x.id}`} className="text-ink hover:text-accent">
                        {x.ending!.title}
                      </Link>{" "}
                      <Badge tone={ENDING_TONE[x.ending!.kind]}>{ENDING_LABEL[x.ending!.kind]}</Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-ink-faint">No endings yet. Play on: your choices decide how it ends.</p>
              )}
              {stories.length > endings.length && (
                <p className="mt-3 border-t border-line pt-3 text-xs text-ink-muted">
                  {stories.length - endings.length} still in progress ·{" "}
                  <Link href="/stories" className="text-accent hover:underline">
                    Continue a story
                  </Link>
                </p>
              )}
            </Panel>
          )}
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
                    <AssetImage src={thumbUrl("character-images", c.images.find((i) => i.isPrimary)!)} alt="" className="h-10 w-10 rounded-full" />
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

          {s.locations.length > 0 && (
            <Panel className="p-6">
              <h2 className="mb-3 font-display text-xl font-semibold">Locations</h2>
              <ul className="space-y-3">
                {s.locations.map((l) => {
                  const bg = l.backgroundId ? bgOf.get(l.backgroundId) : undefined;
                  return (
                    <li key={l.id} className="flex items-center gap-3">
                      <AssetImage
                        src={bg ? thumbUrl("scene-assets", bg) : null}
                        alt=""
                        className="h-10 w-16 shrink-0 rounded-lg"
                        fallback={<span className="h-10 w-16 shrink-0 rounded-lg bg-gradient-to-br from-violet/40 to-accent/30" />}
                      />
                      <span className="text-sm">
                        {l.name}
                        {l.isDefault && <span className="text-ink-faint"> · default</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {s.illustrationLinks.length > 0 && (
                <p className="mt-4 border-t border-line pt-3 text-xs text-ink-muted">
                  {s.illustrationLinks.length} cinematic illustration{s.illustrationLinks.length === 1 ? "" : "s"} linked to story moments
                </p>
              )}
            </Panel>
          )}

          <Panel className="p-6 text-sm">
            <p className="text-ink-muted">Tone: <span className="text-ink">{s.tone || "—"}</span></p>
            <p className="mt-1 text-ink-muted">Pacing: <span className="text-ink">{PACING.find((p) => p.value === s.pacing)?.label}</span></p>
          </Panel>
        </aside>
      </div>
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
