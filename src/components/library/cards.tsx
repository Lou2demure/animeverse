import { AssetImage } from "@/components/ui/asset-image";
import { assetUrl } from "@/lib/visuals/urls";
import Link from "next/link";
import { Clock, Images, PencilLine, Play, Users } from "lucide-react";
import type { CharacterSummary, ScenarioSummary, StorySessionSummary } from "@/lib/data/types";
import type { ScriptSummary } from "@/lib/scripts/format";
import { relativeTime } from "@/lib/utils/cn";
import { ENDING_LABEL, ENDING_TONE } from "@/lib/story/types";
import { ButtonLink } from "@/components/ui/button";
import { StoryCover } from "@/components/library/story-cover";
import { Badge, Panel } from "@/components/ui/panel";

export function CharacterCard({ character }: { character: CharacterSummary }) {
  return (
    <Link href={`/characters/${character.id}`} className="block" data-testid="character-card">
    <Panel className="group h-full overflow-hidden transition hover:-translate-y-0.5 hover:shadow-glow">
      <div className="relative aspect-[3/4] bg-gradient-to-b from-violet/30 to-accent/20">
        {character.primaryImagePath ? (
          <AssetImage src={assetUrl("character-images", character.primaryImagePath)} alt={character.name} className="h-full w-full" />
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

/** A story written in the script editor. */
export function ScriptCard({ script, actions }: { script: ScriptSummary; actions?: React.ReactNode }) {
  const resumable = script.position && !script.position.finished;
  return (
    <Panel className="flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-glow" data-testid="script-card">
      {/* The title below is the same link, so this one stays out of the tab order. */}
      <Link href={`/stories/${script.id}/edit`} tabIndex={-1} aria-hidden>
        <StoryCover id={script.id} thumbnailPath={script.thumbnailPath} />
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-5">
        <Link href={`/stories/${script.id}/edit`} className="font-display text-lg font-semibold text-ink hover:text-accent">
          {script.title}
        </Link>
        {script.scenarioTitle && <p className="text-sm text-ink-muted">{script.scenarioTitle}</p>}
        {script.description && <p className="line-clamp-2 text-sm text-ink-muted">{script.description}</p>}
        <p className="mt-1 text-xs text-ink-faint">
          {script.sceneCount} scene{script.sceneCount === 1 ? "" : "s"} · {script.blockCount} block{script.blockCount === 1 ? "" : "s"} · edited {relativeTime(script.updatedAt)}
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
          {script.blockCount > 0 && (
            <ButtonLink href={resumable ? `/play/${script.id}` : `/play/${script.id}?from=start`} size="sm" icon={<Play className="h-4 w-4" />}>
              {resumable ? "Continue" : "Play"}
            </ButtonLink>
          )}
          <ButtonLink href={`/stories/${script.id}/edit`} size="sm" variant="secondary" icon={<PencilLine className="h-4 w-4" />}>
            Edit
          </ButtonLink>
          {actions && <span className="ml-auto flex items-center">{actions}</span>}
        </div>
      </div>
    </Panel>
  );
}

/** A story played with the old AI storyteller: kept, and read-only. */
export function StoryCard({ story, actions }: { story: StorySessionSummary; actions?: React.ReactNode }) {
  return (
    <Panel className="flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-glow" data-testid="story-card">
      <Link href={`/play/${story.id}`} tabIndex={-1} aria-hidden>
        <StoryCover id={story.id} thumbnailPath={null} />
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-5">
        <div className="mb-1 flex flex-wrap gap-1.5">
          <Badge tone="violet">Earlier story</Badge>
          {story.ending && (
            <Badge tone={ENDING_TONE[story.ending.kind]} data-testid="ending-badge">
              {ENDING_LABEL[story.ending.kind]}
            </Badge>
          )}
        </div>
        <Link href={`/play/${story.id}`} className="font-display text-lg font-semibold text-ink hover:text-accent">
          {story.title}
        </Link>
        {story.scenarioTitle && <p className="text-sm text-ink-muted">{story.scenarioTitle}</p>}
        {story.ending && <p className="text-sm italic text-ink-muted">&ldquo;{story.ending.title}&rdquo;</p>}
        <p className="mt-1 text-xs text-ink-faint">
          {story.messageCount} lines · played {relativeTime(story.lastPlayedAt)}
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
          <ButtonLink href={`/play/${story.id}`} size="sm" icon={<Play className="h-4 w-4" />}>
            Read
          </ButtonLink>
          {actions}
        </div>
      </div>
    </Panel>
  );
}
