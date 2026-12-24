"use client";

import { useMemo, useState } from "react";
import type { VoiceLibrary } from "@/components/audio/character-voice";
import type { UserSettings } from "@/lib/data/types";
import { saveScriptPositionAction } from "@/lib/scripts/actions";
import { compileScript, resumeIndex, type DialogueAudioMap } from "@/lib/scripts/compile";
import type { Script } from "@/lib/scripts/format";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { ScriptPlayer } from "./script-player";
import { useFreshScript } from "./saved-scripts";

/** The play page's player: resumes at the saved place and remembers it as the reader goes. */
export function PlayScript({
  script,
  catalog,
  voices,
  dialogueAudio,
  settings,
  fromStart,
}: {
  script: Script;
  catalog: VisualCatalog;
  voices: VoiceLibrary;
  dialogueAudio: DialogueAudioMap;
  settings: UserSettings;
  fromStart: boolean;
}) {
  useFreshScript(script.id, script.revision);
  const compiled = useMemo(() => compileScript(script.content, catalog, script.playerName, dialogueAudio), [script, catalog, dialogueAudio]);
  const [saveError, setSaveError] = useState(false);
  return (
    <>
      <ScriptPlayer
        title={script.title}
        compiled={compiled}
        sceneNames={script.content.scenes.map((s) => s.name)}
        playerName={script.playerName}
        settings={settings}
        voices={voices}
        startIndex={fromStart ? 0 : resumeIndex(compiled, script.position)}
        editHref={`/stories/${script.id}/edit`}
        onPosition={(p) => {
          // Losing the place is never worth interrupting the story for.
          saveScriptPositionAction(script.id, p).then(
            (res) => setSaveError(!res.ok),
            () => setSaveError(true),
          );
        }}
      />
      {saveError && (
        <p role="status" className="fixed inset-x-0 bottom-3 text-center text-xs text-danger">
          Your place in this story couldn&rsquo;t be saved.
        </p>
      )}
    </>
  );
}
