import type { Metadata } from "next";
import { ScrollText } from "lucide-react";
import { ScriptCard, StoryCard } from "@/components/library/cards";
import { PageHeader } from "@/components/layout/page-header";
import { RecordingCard } from "@/components/replay/recording-card";
import { CopyToEditorButton, DeleteLegacyStoryButton, DeleteScriptButton, DuplicateScriptButton, NewStoryButton } from "@/components/scripts/story-actions";
import { EmptyState, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Stories" };

/** One list failing never hides the others. */
const orNull = <T,>(what: string, p: Promise<T>): Promise<T | null> =>
  p.catch((err) => {
    console.error(`[stories] listing ${what} failed`, err);
    return null;
  });

export default async function StoriesPage() {
  const { repo } = await requireSession();
  const [scripts, sessions, recordings, scenarios] = await Promise.all([
    orNull("scripts", repo.listScripts({ limit: 500 })),
    orNull("stories", repo.listSessions({ limit: 500 })),
    orNull("recordings", repo.listRecordings()),
    repo.listScenarios({ limit: 500 }),
  ]);
  const completed = recordings?.filter((r) => r.status === "completed") ?? [];
  return (
    <>
      <PageHeader
        kicker="Your visual novels"
        title="Stories"
        description="Write your scenes, dialogue and narration, then play them as a visual novel."
        actions={<NewStoryButton scenarios={scenarios} />}
      />
      <section data-testid="scripts">
        {scripts === null ? (
          <LoadError what="Your stories" />
        ) : scripts.length ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {scripts.map((s) => (
              <ScriptCard
                key={s.id}
                script={s}
                actions={
                  <>
                    <DuplicateScriptButton scriptId={s.id} />
                    <DeleteScriptButton scriptId={s.id} title={s.title} />
                  </>
                }
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<ScrollText className="h-8 w-8" />}
            title="Write your first story"
            body={scenarios.length ? "Pick a scenario and start writing. Every line you add becomes part of a playable visual novel." : "Stories are set in a scenario, with its characters and places. Create one to begin."}
            action={<NewStoryButton scenarios={scenarios} />}
          />
        )}
      </section>

      {(sessions === null || sessions.length > 0) && (
        <section className="mt-12" data-testid="legacy-stories">
          <SectionHeader kicker="From before the script editor" title="Earlier stories" />
          <p className="mb-4 max-w-3xl text-sm text-ink-muted">
            Stories you played before Animeverse had a script editor. You can read them from start to finish, or copy one to the editor to change it and write what happens next. The original always
            stays as it is.
          </p>
          {sessions === null ? (
            <LoadError what="Your earlier stories" />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {sessions.map((s) => (
                <StoryCard
                  key={s.id}
                  story={s}
                  actions={
                    <>
                      {s.messageCount > 0 && <CopyToEditorButton from={{ storyId: s.id }} />}
                      <span className="ml-auto">
                        <DeleteLegacyStoryButton storyId={s.id} title={s.title} />
                      </span>
                    </>
                  }
                />
              ))}
            </div>
          )}
        </section>
      )}

      {(recordings === null || completed.length > 0) && (
        <section id="completed-playthroughs" className="mt-12 scroll-mt-6" data-testid="completed-playthroughs">
          <SectionHeader kicker="Saved replays" title="Completed playthroughs" />
          {recordings === null ? (
            <LoadError what="Your recordings" />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {completed.map((r) => (
                <RecordingCard key={r.id} rec={r} />
              ))}
            </div>
          )}
        </section>
      )}
    </>
  );
}

function LoadError({ what }: { what: string }) {
  return (
    <p className="text-sm text-danger" role="alert">
      {what} couldn&rsquo;t be loaded right now. Nothing was deleted; try again in a moment.
    </p>
  );
}
