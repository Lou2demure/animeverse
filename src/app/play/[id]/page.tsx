import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AudioRoot } from "@/components/audio/audio-root";
import { ReplayScreen } from "@/components/replay/replay-screen";
import { PlayScript } from "@/components/scripts/play-script";
import { ButtonLink } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/panel";
import { voiceClipsByCharacter } from "@/lib/audio/schemas";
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
  // Fully recorded stories already have a replay of their own, which also remembers the place.
  const live = await repo.findLiveRecording(id);
  if (live?.status === "completed" && live.turns.length >= legacy.recording.turnCount) redirect(`/replay/${live.id}${fromStart ? "?from=start" : ""}`);
  if (!legacy.recording.frames.length) return <Notice title="This story was never started" body="It was created with the old AI storyteller and has no scenes to show." />;
  const voiceClips = await repo.listVoiceClips(legacy.recording.header.cast.map((c) => c.characterId)).catch(() => []);
  return (
    <>
      <AudioRoot settings={profile.settings.audio} />
      <ReplayScreen
        key={`${id}:${fromStart ? "start" : "continue"}`}
        recording={legacy.recording}
        problems={legacy.problems}
        settings={profile.settings}
        fromStart={fromStart}
        voices={voiceClipsByCharacter(voiceClips)}
        readOnly
      />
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
