import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { ANY_TIME, buildVisualCatalog, type VisualCatalog } from "@/lib/visuals/catalog";
import { toDialogueAudio, type DialogueAudio } from "@/lib/audio/schemas";
import { isInLibrary } from "@/lib/data/asset-schemas";
import { charactersInScript, dialogueAudioInScript, illustrationsInScript, type Script } from "./format";

export type ScriptAssets = {
  /** What can be shown. For the editor: every character of the user; for playing, the ones this story needs. */
  catalog: VisualCatalog;
  /** Characters offered as speakers: the ones chosen for the story, else the cast of the scenario it was written in, else everyone. */
  castIds: string[];
  /** The uploaded recordings and clips the script's blocks use (only those). */
  dialogueAudio: Record<string, DialogueAudio>;
  /** Older stories were written in a scenario, and still use its places. */
  scenario: { protagonistName: string | null } | null;
};

/** Above this many images only the story's own characters are loaded with their art. */
const MAX_EDITOR_IMAGES = 900;

/**
 * Everything a script can show: its characters, any other character it
 * already uses, the places of the scenario it was written in (older stories),
 * and the user's backgrounds and illustrations. Always the current art, read
 * from the signed-in user's own library, so a script can never show someone
 * else's files or a deleted one.
 */
export async function loadScriptAssets(repo: DataRepository, script: Pick<Script, "scenarioId" | "content">, { editing = false }: { editing?: boolean } = {}): Promise<ScriptAssets> {
  const [scenario, everyone, backgrounds, allIllustrations] = await Promise.all([
    script.scenarioId ? repo.getScenario(script.scenarioId) : null,
    repo.listCharacters({ limit: 1000 }),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
  ]);
  const names = new Map(everyone.map((c) => [c.id, c.name]));
  const castIds = (script.content.cast ?? (scenario ? scenario.cast.map((m) => m.characterId) : everyone.map((c) => c.id))).filter((id) => names.has(id));
  const needed = [...new Set([...castIds, ...charactersInScript(script.content).filter((id) => names.has(id))])];
  // The editor can add any character to the story, so it knows them all.
  const all = editing && everyone.reduce((n, c) => n + c.imageCount, 0) <= MAX_EDITOR_IMAGES;
  const ids = editing ? [...new Set([...needed, ...names.keys()])] : needed;
  // Playing only needs the pictures the story uses. Objects made for other stories' scenes are never loaded.
  const used = illustrationsInScript(script.content);
  const illustrations = allIllustrations.filter((i) => used.has(i.id) || (editing && isInLibrary(i)));
  const wanted = new Set(dialogueAudioInScript(script.content));
  const hasSound = editing || !!scenario || script.content.scenes.some((s) => s.audio);
  const [images, display, audio, dialogueFiles] = await Promise.all([
    needed.length || all ? repo.listAllCharacterImages(all ? undefined : needed) : ({} as Awaited<ReturnType<DataRepository["listAllCharacterImages"]>>),
    repo.getStageDisplay(scenario?.id ?? null, ids).catch(() => undefined),
    // Sound is never allowed to stop a story from opening.
    hasSound ? repo.getSceneAudio(scenario?.id ?? null).catch(() => undefined) : undefined,
    wanted.size ? repo.listAudioAssets("dialogue").catch(() => []) : [],
  ]);
  const dialogueAudio: Record<string, DialogueAudio> = {};
  for (const a of dialogueFiles) {
    const d = wanted.has(a.id) ? toDialogueAudio(a) : null;
    if (d) dialogueAudio[d.id] = d;
  }
  const catalog = buildVisualCatalog({
    scenario: {
      locations: scenario?.locations ?? [],
      dialogueTheme: scenario?.dialogueTheme ?? null,
      cast: ids.map((characterId) => ({ characterId, role: "supporting" as const, relationshipToProtagonist: "strangers" as const, relationshipNotes: "", presentAtStart: true })),
      // Any of the user's illustrations can be shown; the script says when.
      illustrationLinks: illustrations.map((i) => ({ illustrationId: i.id, ...ANY_TIME, characterIds: i.characterIds })),
    },
    characters: ids.map((id) => ({ id, name: names.get(id)!, images: images[id] ?? [] })),
    backgrounds,
    illustrations,
    display,
    audio,
  });
  return {
    catalog,
    castIds,
    dialogueAudio,
    scenario: scenario ? { protagonistName: scenario.protagonist?.name ?? null } : null,
  };
}
