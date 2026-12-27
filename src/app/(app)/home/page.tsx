import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Compass, LibraryBig, PencilLine, Play, UserRoundPlus } from "lucide-react";
import { CharacterCard, ScenarioCard, ScriptCard } from "@/components/library/cards";
import { SceneBackdrop } from "@/components/scene/scene-backdrop";
import { StoryCover } from "@/components/library/story-cover";
import { ButtonLink } from "@/components/ui/button";
import { Badge, EmptyState, Panel, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { relativeTime } from "@/lib/utils/cn";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage() {
  const { repo } = await requireSession();
  const [profile, scripts, scenarios, characters, counts] = await Promise.all([
    repo.getProfile(),
    repo.listScripts({ limit: 4 }).catch((err) => {
      console.error("[home] listing stories failed", err);
      return [];
    }),
    repo.listScenarios({ limit: 3 }),
    repo.listCharacters({ limit: 6 }),
    repo.counts(),
  ]);
  const current = scripts[0] ?? null;
  const reading = !!current?.position && !current.position.finished;

  return (
    <div className="space-y-12">
      {/* Continue writing hero */}
      <section className="relative overflow-hidden rounded-3xl border border-line text-white shadow-panel">
        <SceneBackdrop preset={current ? "sakura" : "twilight"} petals={8} seed={3} />
        {current?.thumbnailPath && <StoryCover id={current.id} thumbnailPath={current.thumbnailPath} className="!absolute inset-0 !aspect-auto" />}
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
        <div className="relative z-10 flex min-h-[280px] flex-col justify-end gap-4 p-6 sm:min-h-[320px] sm:p-10">
          <p className="text-sm text-white/75">
            Welcome back, <span className="text-white">{profile.displayName}</span>.
          </p>
          {current ? (
            <>
              <div>
                <Badge tone="accent" className="mb-2 bg-black/30">
                  Continue writing
                </Badge>
                <h1 className="font-display text-3xl font-bold sm:text-4xl">{current.title}</h1>
                <p className="mt-1 text-sm text-white/75">
                  {current.scenarioTitle ? `${current.scenarioTitle} · ` : ""}edited {relativeTime(current.updatedAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <ButtonLink href={`/stories/${current.id}/edit`} size="lg" icon={<PencilLine className="h-4 w-4" />}>
                  Keep writing
                </ButtonLink>
                {current.blockCount > 0 && (
                  <ButtonLink href={reading ? `/play/${current.id}` : `/play/${current.id}?from=start`} size="lg" variant="secondary" icon={<Play className="h-4 w-4" />}>
                    {reading ? "Continue playing" : "Play"}
                  </ButtonLink>
                )}
              </div>
            </>
          ) : (
            <div className="max-w-xl">
              <h1 className="font-display text-3xl font-bold sm:text-4xl">Your first story is waiting.</h1>
              <p className="mt-2 text-sm leading-relaxed text-white/80">
                Create your characters, set up a scenario, and write the script. Animeverse turns it into a playable visual novel.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Quick create */}
      <section>
        <SectionHeader kicker="Create" title="Start something new" />
        <div className="grid gap-4 sm:grid-cols-3">
          <QuickLink href="/characters/new" icon={<UserRoundPlus />} title="New character" body={`${counts.characters} in your library`} />
          <QuickLink href="/scenarios/new" icon={<LibraryBig />} title="New scenario" body={`${counts.scenarios} saved`} />
          <QuickLink href="/stories" icon={<BookOpen />} title="Stories" body={`${counts.stories} saved`} />
        </div>
      </section>

      <section>
        <SectionHeader kicker="Library" title="Recent stories" />
        {scripts.length ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {scripts.map((s) => (
              <ScriptCard key={s.id} script={s} />
            ))}
          </div>
        ) : (
          <EmptyState icon={<Play />} title="No stories yet" body="Stories you write appear here so you can pick up where you left off." />
        )}
      </section>

      <div className="grid gap-12 lg:grid-cols-2">
        <section>
          <SectionHeader kicker="Worlds" title="Your scenarios" />
          {scenarios.length ? (
            <div className="grid gap-4">
              {scenarios.map((s) => (
                <ScenarioCard key={s.id} scenario={s} />
              ))}
            </div>
          ) : (
            <EmptyState icon={<LibraryBig />} title="No scenarios yet" body="Scenarios hold your premise, setting, genres and cast." />
          )}
        </section>
        <section>
          <SectionHeader kicker="Cast" title="Your characters" />
          {characters.length ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {characters.map((c) => (
                <CharacterCard key={c.id} character={c} />
              ))}
            </div>
          ) : (
            <EmptyState icon={<UserRoundPlus />} title="No characters yet" body="Characters can be reused across any number of scenarios." />
          )}
        </section>
      </div>

      <section>
        <SectionHeader kicker="Discover" title="Explore stories" />
        <Link href="/explore" className="block">
          <Panel className="flex items-center gap-4 p-5 transition hover:shadow-glow">
            <Compass className="h-8 w-8 text-accent" />
            <div>
              <p className="font-display text-lg text-ink">Community scenarios</p>
              <p className="text-sm text-ink-muted">Browse scenarios other players have published.</p>
            </div>
          </Panel>
        </Link>
      </section>
    </div>
  );
}

function QuickLink({ href, icon, title, body }: { href: string; icon: React.ReactNode; title: string; body: string }) {
  return (
    <Link href={href} className="group">
      <Panel className="flex h-full items-center gap-4 p-5 transition group-hover:-translate-y-0.5 group-hover:shadow-glow">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent [&_svg]:h-5 [&_svg]:w-5">
          {icon}
        </span>
        <span>
          <span className="block font-display text-lg text-ink">{title}</span>
          <span className="block text-xs text-ink-muted">{body}</span>
        </span>
      </Panel>
    </Link>
  );
}
