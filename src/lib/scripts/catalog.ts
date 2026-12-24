import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { buildVisualCatalog, type VisualCatalog } from "@/lib/visuals/catalog";
import { toDialogueAudio, voiceClipsByCharacter, type DialogueAudio } from "@/lib/audio/schemas";
import type { VoiceClip } from "@/lib/voice/select";
import { charactersInScript, dialogueAudioInScript, type Script } from "./format";

export type ScriptAssets = {
  catalog: VisualCatalog;
  /** Characters offered in the editor: the scenario's cast (everyone, if the scenario was deleted). */
  castIds: string[];
  voices: Record<string, VoiceClip[]>;
  /** The uploaded recordings and clips the script's blocks use (only those). */
  dialogueAudio: Record<string, DialogueAudio>;
  scenario: { id: string; title: string; protagonistName: string | null } | null;
};

/**
 * Everything a script can show: its scenario's cast and locations, any other
 * character it already uses, and the user's backgrounds and illustrations.
 * Always the current art, read from the signed-in user's own library, so a
 * script can never show someone else's files or a deleted one.
 */
export async function loadScriptAssets(repo: DataRepository, script: Pick<Script, "scenarioId" | "content">): Promise<ScriptAssets> {
  const [scenario, everyone, backgrounds, illustrations] = await Promise.all([
    script.scenarioId ? repo.getScenario(script.scenarioId) : null,
    repo.listCharacters({ limit: 1000 }),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
  ]);
  const names = new Map(everyone.map((c) => [c.id, c.name]));
  const castIds = (scenario ? scenario.cast.map((m) => m.characterId) : everyone.map((c) => c.id)).filter((id) => names.has(id));
  const ids = [...new Set([...castIds, ...charactersInScript(script.content).filter((id) => names.has(id))])];
  const wanted = new Set(dialogueAudioInScript(script.content));
  const [images, display, audio, voiceClips, dialogueFiles] = await Promise.all([
    ids.length ? repo.listAllCharacterImages(ids) : ({} as Awaited<ReturnType<DataRepository["listAllCharacterImages"]>>),
    repo.getStageDisplay(scenario?.id ?? null, ids).catch(() => undefined),
    // Sound is never allowed to stop a story from opening.
    repo.getSceneAudio(scenario?.id ?? null).catch(() => undefined),
    ids.length ? repo.listVoiceClips(ids).catch(() => []) : [],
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
      illustrationLinks: illustrations.map((i) => ({
        illustrationId: i.id,
        trigger: "custom" as const,
        condition: "",
        characterIds: i.characterIds,
        chapter: null,
        locationId: null,
        playOnce: false,
      })),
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
    voices: voiceClipsByCharacter(voiceClips),
    dialogueAudio,
    scenario: scenario ? { id: scenario.id, title: scenario.title, protagonistName: scenario.protagonist?.name ?? null } : null,
  };
}
