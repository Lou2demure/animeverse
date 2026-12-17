import type { Metadata } from "next";
import { Film, ScrollText } from "lucide-react";
import { StoryCard } from "@/components/library/cards";
import { DeleteStoryButton } from "@/components/play/story-card-actions";
import { RecordingCard } from "@/components/replay/recording-card";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Stories" };

export default async function StoriesPage() {
  const { repo } = await requireSession();
  const [sessions, recordings, scenarios] = await Promise.all([
    repo.listSessions(),
    repo.listRecordings().catch((err) => {
      console.error("[stories] listing recordings failed", err);
      return null;
    }),
    repo.listScenarios({ limit: 500 }),
  ]);
  const ready = new Set(scenarios.filter((s) => s.status === "ready").map((s) => s.id));
  const completed = recordings?.filter((r) => r.status === "completed") ?? [];
  return (
    <>
      <PageHeader
        kicker="Your playthroughs"
        title="Stories"
        description="Every story you start is saved after each turn, with its dialogue, decisions, relationships and memories. Pick one to continue."
      />
      <section id="completed-playthroughs" className="mb-10 scroll-mt-6" data-testid="completed-playthroughs">
        <SectionHeader kicker="Replay without AI" title="Completed Playthroughs" />
        <p className="mb-4 max-w-3xl text-sm text-ink-muted">
          Each story you finish is saved here as a script, and so is any story you save with &ldquo;To script&rdquo; while playing. Replays show the original
          dialogue, art and scenes in order, with no choices and no AI, so they cost nothing to watch.
        </p>
        {recordings === null ? (
          <p className="text-sm text-danger" role="alert">
            Your recordings couldn&rsquo;t be loaded right now.
          </p>
        ) : completed.length ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {completed.map((r) => (
              <RecordingCard key={r.id} rec={r} canStartNew={!!r.scenarioId && ready.has(r.scenarioId)} />
            ))}
          </div>
        ) : (
          <EmptyState icon={<Film className="h-8 w-8" />} title="No completed playthroughs yet" body="Reach an ending, or press “To script” while playing, and the story is saved here to replay for free." />
        )}
      </section>
      <SectionHeader kicker="Play with the AI" title="Your AI playthroughs" />
      {sessions.length ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {sessions.map((s) => (
            <StoryCard key={s.id} story={s} actions={<DeleteStoryButton storyId={s.id} title={s.title} />} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<ScrollText className="h-8 w-8" />} title="No stories yet" body="Start a story from one of your scenarios and it will be saved here." />
      )}
    </>
  );
}
