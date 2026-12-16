import type { Metadata } from "next";
import { ScrollText } from "lucide-react";
import { StoryCard } from "@/components/library/cards";
import { DeleteStoryButton } from "@/components/play/story-card-actions";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Stories" };

export default async function StoriesPage() {
  const { repo } = await requireSession();
  const sessions = await repo.listSessions();
  return (
    <>
      <PageHeader
        kicker="Your playthroughs"
        title="Stories"
        description="Every story you start is saved after each turn, with its dialogue, decisions, relationships and memories. Pick one to continue."
      />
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
