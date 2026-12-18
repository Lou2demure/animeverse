import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlayScreen } from "@/components/play/play-screen";
import { AudioRoot } from "@/components/audio/audio-root";
import { requireSession } from "@/lib/auth/session";
import { loadStoryCatalog } from "@/lib/story/catalog";
import { toPlayView } from "@/lib/story/view";
import { carriedSceneMusic } from "@/lib/audio/carry";
import { voiceClipsByCharacter } from "@/lib/audio/schemas";

/** Story and image-description AI calls run as server actions on this page; give them room on Vercel. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Play" };

/**
 * The game screen. Everything is read from the saved story on every request,
 * so a reload (or another device) resumes exactly where the player stopped.
 */
export default async function PlayPage({ params }: PageProps<"/play/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { repo } = await requireSession();
  const state = await repo.getStory(id);
  if (!state) notFound();
  const [catalog, profile] = await Promise.all([loadStoryCatalog(repo, state, { withDisplay: true }), repo.getProfile()]);
  const [carriedMusic, voiceClips] = await Promise.all([
    carriedSceneMusic(repo, state, catalog.audio),
    // Each cast member's own voice library (none yet, or no migration: the story just has no voices).
    repo.listVoiceClips(catalog.characters.map((c) => c.id)).catch((err) => {
      console.error("[voice] voice clips unavailable", err);
      return [];
    }),
  ]);
  return (
    <>
      <AudioRoot settings={profile.settings.audio} />
      <PlayScreen key={state.session.id} view={toPlayView(state)} catalog={catalog} settings={profile.settings} carriedMusic={carriedMusic} voices={voiceClipsByCharacter(voiceClips)} />
    </>
  );
}
