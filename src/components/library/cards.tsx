import Link from "next/link";
import { Clock, Images, Users } from "lucide-react";
import type { CharacterSummary, ScenarioSummary, StorySessionSummary } from "@/lib/data/types";
import { relativeTime } from "@/lib/utils/cn";
import { Badge, Panel } from "@/components/ui/panel";

export function CharacterCard({ character }: { character: CharacterSummary }) {
  return (
    <Link href={`/characters/${character.id}`} className="block" data-testid="character-card">
    <Panel className="group h-full overflow-hidden transition hover:-translate-y-0.5 hover:shadow-glow">
      <div className="relative aspect-[3/4] bg-gradient-to-b from-violet/30 to-accent/20">
        {character.primaryImagePath ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated file route
          <img
            src={`/api/files/character-images/${character.primaryImagePath}`}
            alt={character.name}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="absolute inset-0 grid place-items-center font-display text-5xl text-white/70">
            {character.name.slice(0, 1)}
          </span>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10">
          <p className="font-display text-lg font-semibold text-white">{character.name}</p>
          {character.occupation && <p className="text-xs text-white/70">{character.occupation}</p>}
        </div>
      </div>
      <div className="space-y-2 p-3">
        {character.tagline && <p className="line-clamp-2 text-xs text-ink-muted">{character.tagline}</p>}
        <div className="flex flex-wrap items-center gap-1">
          {character.folder && <Badge tone="gold">{character.folder}</Badge>}
          {character.tags.slice(0, 2).map((t) => (
            <Badge key={t}>{t}</Badge>
          ))}
          {character.imageCount > 0 && (
            <span className="ml-auto flex items-center gap-1 text-[11px] text-ink-faint">
              <Images className="h-3 w-3" /> {character.imageCount}
            </span>
          )}
        </div>
      </div>
    </Panel>
    </Link>
  );
}

export function ScenarioCard({ scenario, href }: { scenario: ScenarioSummary; href?: string }) {
  return (
    <Link href={href ?? `/scenarios/${scenario.id}`} className="block h-full" data-testid="scenario-card">
    <Panel className="flex h-full flex-col p-5 transition hover:-translate-y-0.5 hover:shadow-glow">
      <div className="mb-2 flex flex-wrap gap-1.5">
        {scenario.status === "draft" && <Badge>Draft</Badge>}
        {scenario.genres.slice(0, 3).map((g) => (
          <Badge key={g} tone="violet">
            {g}
          </Badge>
        ))}
      </div>
      <p className="font-display text-lg font-semibold text-ink">{scenario.title}</p>
      <p className="mt-1 line-clamp-3 flex-1 text-sm text-ink-muted">{scenario.description || "No description yet."}</p>
      <div className="mt-4 flex items-center gap-4 text-xs text-ink-faint">
        <span className="flex items-center gap-1">
          <Users className="h-3.5 w-3.5" /> {scenario.characterCount}
        </span>
        <span className="flex items-center gap-1">
          <Clock className="h-3.5 w-3.5" /> {relativeTime(scenario.updatedAt)}
        </span>
      </div>
    </Panel>
    </Link>
  );
}

export function StoryCard({ story }: { story: StorySessionSummary }) {
  return (
    <Panel className="p-5 transition hover:-translate-y-0.5 hover:shadow-glow">
      <div className="mb-2 flex gap-1.5">
        <Badge tone={story.status === "active" ? "accent" : story.status === "completed" ? "success" : "default"}>
          {story.status}
        </Badge>
        {story.chapterIndex && <Badge tone="gold">Chapter {story.chapterIndex}</Badge>}
      </div>
      <p className="font-display text-lg font-semibold text-ink">{story.title}</p>
      {story.scenarioTitle && <p className="text-sm text-ink-muted">{story.scenarioTitle}</p>}
      <p className="mt-3 text-xs text-ink-faint">
        {story.messageCount} lines · played {relativeTime(story.lastPlayedAt)}
      </p>
    </Panel>
  );
}

export function PhaseNotice({ phase, children }: { phase: number; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-violet/30 bg-violet/10 px-4 py-3 text-sm text-ink-muted">
      <Badge tone="violet" className="mt-0.5 shrink-0">
        Phase {phase}
      </Badge>
      <p>{children}</p>
    </div>
  );
}
