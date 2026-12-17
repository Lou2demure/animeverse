"use client";

import { useEffect, useMemo } from "react";
import { Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAudioEngine } from "@/lib/audio/engine";
import type { ResolvedSceneAudio } from "@/lib/audio/schemas";
import { useAudio } from "./use-audio";

/**
 * Drives the scene's music and environmental sounds. Give it the audio of
 * the scene on screen; it only acts when that audio changes (a new scene),
 * never on dialogue lines. Leaving the screen fades everything out.
 */
export function SceneAudio({ audio, sceneKey }: { audio: ResolvedSceneAudio; sceneKey: string | null }) {
  const snap = useAudio();
  // A stable identity for "what this scene sounds like".
  const signature = useMemo(() => JSON.stringify(audio), [audio]);
  const parsed = useMemo(() => JSON.parse(signature) as ResolvedSceneAudio, [signature]);

  useEffect(() => {
    getAudioEngine().setScene(parsed, sceneKey);
  }, [parsed, sceneKey]);

  useEffect(() => () => getAudioEngine().stopScene(), []);

  const hasAudio = audio.music.mode === "track" || audio.ambience.length > 0 || snap.musicId !== null;
  const needsGesture = snap.status !== "ready" && hasAudio && !snap.settings.muted;

  return (
    <>
      <div
        hidden
        data-testid="audio-state"
        data-status={snap.status}
        data-music={snap.musicId ?? ""}
        data-ambience={snap.ambienceIds.join(",")}
        data-failed={snap.failed.join(",")}
      />
      {needsGesture && (
        <div className="flex items-center justify-center gap-2 text-xs text-ink-muted" role="status" data-testid="enable-sound">
          {snap.status === "blocked" ? "Your browser paused the sound." : "This scene has music."}
          <Button size="sm" variant="secondary" icon={<Volume2 className="h-3.5 w-3.5" />} onClick={() => getAudioEngine().unlock()} data-sfx="none">
            Enable sound
          </Button>
        </div>
      )}
    </>
  );
}
