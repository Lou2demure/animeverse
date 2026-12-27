import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AudioRoot } from "@/components/audio/audio-root";
import { PlayScript } from "@/components/scripts/play-script";
import { LegacyStoryReader } from "@/components/story/legacy-story-reader";
import { ButtonLink } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { loadScriptAssets } from "@/lib/scripts/catalog";
import { parseScript, ScriptUnreadableError } from "@/lib/scripts/format";
import { loadLegacyStory } from "@/lib/story/legacy";

export const metadata: Metadata = { title: "Play" };

/**
 * Plays a story written in the script editor. The whole story is loaded up
 * front; clicking through it makes no requests except saving the reader's
 * place. Old AI stories keep their /play links: they open read-only, exactly
 * as they were played. Nothing on this page can call an AI.
 */
export default async function PlayPage({ params, searchParams }: PageProps<"/play/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { repo } = await requireSession();
  const [stored, profile, sp] = await Promise.all([repo.getScript(id), repo.getProfile(), searchParams]);
  const fromStart = sp.from === "start";

  if (stored) {
    let script;
    try {
      script = parseScript(stored);
    } catch (err) {
      if (err instanceof ScriptUnreadableError) return <Notice title="This story can’t be opened" body={err.message} />;
      throw err;
    }
    const assets = await loadScriptAssets(repo, script);
    return (
      <>
        <AudioRoot settings={profile.settings.audio} />
        <PlayScript
          key={`${id}:${script.revision}:${fromStart ? "start" : "continue"}`}
          script={script}
          catalog={assets.catalog}
          voices={assets.voices}
          dialogueAudio={assets.dialogueAudio}
          settings={profile.settings}
          fromStart={fromStart}
        />
      </>
    );
  }

  const legacy = await loadLegacyStory(repo, id);
  if (!legacy) notFound();
  if (!legacy.frames.length) return <Notice title="This story was never started" body="It was created with the old AI storyteller and has no scenes to show." />;
  return (
    <>
      <AudioRoot settings={profile.settings.audio} />
      <LegacyStoryReader key={id} story={legacy} settings={profile.settings} />
    </>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div className="grid min-h-dvh place-items-center px-6">
      <ErrorNotice
        title={title}
        body={body}
        action={
          <ButtonLink href="/stories" size="sm" variant="secondary">
            Your stories
          </ButtonLink>
        }
      />
    </div>
  );
}
