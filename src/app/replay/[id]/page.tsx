import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { ReplayScreen } from "@/components/replay/replay-screen";
import { AudioRoot } from "@/components/audio/audio-root";
import { ButtonLink } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { loadReplay } from "@/lib/replay/load";
import { voiceClipsByCharacter } from "@/lib/audio/schemas";

export const metadata: Metadata = { title: "Replay" };

/**
 * Replay Mode. A separate route from /play on purpose: it loads a saved
 * recording and nothing else. No story engine, no AI client and no AI
 * settings are imported anywhere on this path (tests/unit/replay.test.ts
 * checks the imports), so a replay can't make an AI request.
 */
export default async function ReplayPage({ params, searchParams }: PageProps<"/replay/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { repo } = await requireSession();
  const [loaded, profile, sp] = await Promise.all([loadReplay(repo, id), repo.getProfile(), searchParams]);
  if (!loaded) notFound();
  if (!loaded.ok) {
    return (
      <div className="mx-auto grid min-h-dvh max-w-xl place-items-center px-6">
        <div className="vn-panel grid gap-3 rounded-2xl px-6 py-6 text-center" role="alert" data-testid="replay-error">
          <AlertTriangle className="mx-auto h-8 w-8 text-gold" aria-hidden />
          <p className="font-display text-xl font-semibold text-ink">This replay can&rsquo;t be played</p>
          <p className="text-sm text-ink-muted">{loaded.error}</p>
          <p className="text-xs text-ink-faint">Nothing was regenerated and no AI was used.</p>
          <div>
            <ButtonLink href="/stories#completed-playthroughs" size="sm" variant="secondary">
              Back to the library
            </ButtonLink>
          </div>
        </div>
      </div>
    );
  }
  // The cast's voice clips (live, like the art): a deleted clip is simply skipped.
  const voiceClips = await repo.listVoiceClips(loaded.recording.header.cast.map((c) => c.characterId)).catch(() => []);
  return (
    <>
      <AudioRoot settings={profile.settings.audio} />
      <ReplayScreen
      voices={voiceClipsByCharacter(voiceClips)}
      key={`${id}:${sp.from === "start" ? "start" : "continue"}`}
      recording={loaded.recording}
      problems={loaded.problems}
      settings={profile.settings}
      fromStart={sp.from === "start"}
      />
    </>
  );
}
