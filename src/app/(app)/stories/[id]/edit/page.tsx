import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { ScriptEditor } from "@/components/scripts/script-editor";
import { ErrorNotice } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { loadScriptAssets } from "@/lib/scripts/catalog";
import { pruneDialogueAudio } from "@/lib/services/audio";
import { parseScript, ScriptUnreadableError, type Script } from "@/lib/scripts/format";

export const metadata: Metadata = { title: "Edit story" };

export default async function EditStoryPage({ params }: PageProps<"/stories/[id]/edit">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const session = await requireSession();
  const { repo } = session;
  const [stored, profile] = await Promise.all([repo.getScript(id), repo.getProfile()]);
  if (!stored) {
    // Old AI stories can't be edited in place; they open to read, and can be copied into a script.
    if (await repo.getStory(id, { messageLimit: 1 })) redirect(`/play/${id}`);
    notFound();
  }
  let script: Script;
  try {
    script = parseScript(stored);
  } catch (err) {
    if (err instanceof ScriptUnreadableError) return <ErrorNotice title="This story can’t be opened" body={err.message} />;
    throw err;
  }
  // Recordings no story uses any more (removed or replaced over a day ago) are cleared quietly.
  after(() => pruneDialogueAudio(session));
  return <ScriptEditor key={id} script={script} assets={await loadScriptAssets(repo, script, { editing: true })} settings={profile.settings} />;
}
