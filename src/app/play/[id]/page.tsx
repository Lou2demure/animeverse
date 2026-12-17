import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlayScreen } from "@/components/play/play-screen";
import { AudioRoot } from "@/components/audio/audio-root";
import { requireSession } from "@/lib/auth/session";
import { loadStoryCatalog } from "@/lib/story/catalog";
import { toPlayView } from "@/lib/story/view";
import { carriedSceneMusic } from "@/lib/audio/carry";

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
  const carriedMusic = await carriedSceneMusic(repo, state, catalog.audio);
  return (
    <>
      <AudioRoot settings={profile.settings.audio} />
      <PlayScreen key={state.session.id} view={toPlayView(state)} catalog={catalog} settings={profile.settings} carriedMusic={carriedMusic} />
    </>
  );
}
