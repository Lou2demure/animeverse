"use client";

import { useState } from "react";
import { SlidersHorizontal, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { AudioSettingsPanel } from "./audio-settings-panel";
import { useAudio, useAudioSettingsWriter } from "./use-audio";

/** Player toolbar: a mute switch and the audio settings, without leaving the story. */
export function AudioMenuButton() {
  const { settings } = useAudio();
  const { update } = useAudioSettingsWriter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        icon={settings.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        onClick={() => update({ muted: !settings.muted })}
        aria-pressed={settings.muted}
        aria-label={settings.muted ? "Unmute" : "Mute"}
        data-sfx="none"
      >
        <span className="hidden sm:inline">{settings.muted ? "Muted" : "Sound"}</span>
      </Button>
      <Button variant="secondary" size="sm" icon={<SlidersHorizontal className="h-4 w-4" />} onClick={() => setOpen(true)} aria-label="Audio settings">
        <span className="hidden lg:inline">Audio</span>
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Audio settings" className="w-[min(96vw,640px)]">
        <div className="p-5">{open && <AudioSettingsPanel compact />}</div>
      </Modal>
    </>
  );
}
