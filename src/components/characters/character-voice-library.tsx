"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Mic, RefreshCw, Trash2, Upload, Volume2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input, Select } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { PreviewButton, pickAudioFiles } from "@/components/audio/audio-library";
import { deleteAudioAction, updateAudioAction } from "@/lib/audio/actions";
import { uploadAudioFile } from "@/lib/audio/client-upload";
import { getAudioEngine } from "@/lib/audio/engine";
import { AUDIO_FORMATS_TEXT, MAX_VOICE_BYTES, MAX_VOICE_CLIPS_PER_CHARACTER, audioNameFromFile, formatDuration, toVoiceClip, type AudioAsset } from "@/lib/audio/schemas";
import { VOICE_EMOTIONS, voiceEmotionLabel, type VoiceEmotion } from "@/lib/voice/emotions";
import { chooseVoiceClip, type VoiceClip } from "@/lib/voice/select";
import { cn } from "@/lib/utils/cn";
import { formatBytes } from "@/lib/utils/format";

type UploadItem = { name: string; status: "uploading" | "done" | "error"; note?: string };

/**
 * A character's own voice library (Character editor → Voice). Clips are
 * filed by emotion; while a story plays, a line's emotion picks a clip from
 * the matching category (falling back to Normal). Uses the same storage,
 * upload checks and player as the Audio library.
 */
export function CharacterVoiceLibrary({ characterId, characterName, initialClips }: { characterId: string; characterName: string; initialClips: AudioAsset[] }) {
  const [clips, setClips] = useState(initialClips);
  const [category, setCategory] = useState<VoiceEmotion>("normal");
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const who = characterName || "this character";

  const counts = Object.fromEntries(VOICE_EMOTIONS.map((e) => [e.value, clips.filter((c) => c.emotion === e.value).length])) as Record<VoiceEmotion, number>;
  const shown = clips.filter((c) => c.emotion === category);
  const bytes = clips.reduce((n, c) => n + c.byteSize, 0);

  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    const items: UploadItem[] = files.map((f) => ({ name: f.name, status: "uploading" }));
    setUploads(items);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const n = counts[category] + i + 1;
      const res = await uploadAudioFile(f, {
        meta: { name: audioNameFromFile(f.name) || `${who} ${voiceEmotionLabel(category)} ${n}`, category: "voice", characterId, emotion: category, tags: [] },
      });
      if (res.ok) {
        const asset = res.asset;
        setClips((list) => (list.some((c) => c.id === asset.id) ? list : [...list, asset]));
        items[i] = { name: f.name, status: "done", note: res.duplicate ? `already in ${who}'s voice as "${asset.name}"` : undefined };
      } else {
        items[i] = { name: f.name, status: "error", note: res.error };
      }
      setUploads([...items]);
    }
    setBusy(false);
  }

  return (
    <Panel className="space-y-6 p-6 sm:p-8" data-testid="voice-library">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mb-1 text-[11px] uppercase tracking-[0.25em] text-accent">Voice</p>
          <h2 className="font-display text-2xl font-semibold">{who}&rsquo;s voice clips</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-muted">
            Short recordings that play now and then while {who} speaks, picked by the line&rsquo;s emotion. If a category is empty, a Normal clip plays instead;
            with no clips at all, {who} simply doesn&rsquo;t speak aloud.
          </p>
        </div>
        <p className="text-xs text-ink-faint" data-testid="voice-total">
          {clips.length} clip{clips.length === 1 ? "" : "s"} · {formatBytes(bytes)}
        </p>
      </div>

      <TestVoice characterId={characterId} clips={clips} initial={category} />

      <div role="tablist" aria-label="Voice categories" className="flex flex-wrap gap-1.5">
        {VOICE_EMOTIONS.map((e) => (
          <button
            key={e.value}
            type="button"
            role="tab"
            aria-selected={category === e.value}
            onClick={() => setCategory(e.value)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs transition",
              category === e.value ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-muted hover:border-accent hover:text-ink",
              counts[e.value] === 0 && category !== e.value && "opacity-70",
            )}
          >
            {e.label} ({counts[e.value]})
          </button>
        ))}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void upload(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-5 text-center transition",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong",
        )}
        data-testid="voice-dropzone"
      >
        <Upload className="h-5 w-5 text-accent" />
        <p className="text-sm text-ink">
          Drop recordings here or{" "}
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || clips.length >= MAX_VOICE_CLIPS_PER_CHARACTER}
            onClick={async () => upload(await pickAudioFiles(true))}
            aria-label={`Add ${voiceEmotionLabel(category)} clips`}
          >
            Add {voiceEmotionLabel(category)} clips
          </Button>
        </p>
        <p className="text-xs text-ink-faint">
          {AUDIO_FORMATS_TEXT} · up to {Math.round(MAX_VOICE_BYTES / 1048576)} MB each · {MAX_VOICE_CLIPS_PER_CHARACTER} clips per character · added to{" "}
          {voiceEmotionLabel(category)}
        </p>
      </div>

      {uploads.length > 0 && (
        <ul className="space-y-1 text-sm" aria-live="polite" data-testid="voice-upload-progress">
          {uploads.map((u, i) => (
            <li key={i} className="flex items-center gap-2">
              {u.status === "uploading" && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
              {u.status === "done" && <CheckCircle2 className="h-4 w-4 text-success" />}
              {u.status === "error" && <XCircle className="h-4 w-4 text-danger" />}
              <span className={cn(u.status === "error" ? "text-danger" : u.status === "done" ? "text-success" : "text-ink-muted")}>
                {u.name}
                {u.status === "done" && (u.note ? `: ${u.note}` : " added")}
                {u.status === "error" && `: ${u.note}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {shown.length === 0 ? (
        <p className="text-sm text-ink-faint" data-testid="voice-empty">
          No {voiceEmotionLabel(category).toLowerCase()} clips yet.{category !== "normal" && counts.normal > 0 && " Lines with this emotion use a Normal clip for now."}
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line" data-testid="voice-clips">
          {shown.map((c) => (
            <ClipRow
              key={c.id}
              clip={c}
              onChange={(next) => setClips((list) => list.map((x) => (x.id === next.id ? next : x)))}
              onGone={() => setClips((list) => list.filter((x) => x.id !== c.id))}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ClipRow({ clip, onChange, onGone }: { clip: AudioAsset; onChange: (a: AudioAsset) => void; onGone: () => void }) {
  const [name, setName] = useState(clip.name);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [working, setWorking] = useState(false);

  async function save(patch: { name?: string; emotion?: VoiceEmotion }) {
    setNote(null);
    const res = await updateAudioAction(clip.id, patch);
    if (!res.ok) return setNote({ tone: "error", text: res.error });
    onChange({ ...clip, ...patch, updatedAt: new Date().toISOString() });
    setNote({ tone: "ok", text: patch.emotion ? `Moved to ${voiceEmotionLabel(patch.emotion)}` : "Saved" });
  }

  return (
    <li className="flex flex-wrap items-center gap-3 bg-bg-elevated/40 px-3 py-2.5" data-testid="voice-clip" data-id={clip.id}>
      <PreviewButton asset={clip} />
      <div className="min-w-[10rem] flex-1">
        <Input
          aria-label={`Name of ${clip.name}`}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name.trim() !== clip.name && void save({ name: name.trim() })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="h-9 text-sm"
        />
        <p className="mt-1 text-xs text-ink-faint">
          <span data-testid="voice-duration">{formatDuration(clip.durationMs)}</span> · {formatBytes(clip.byteSize)}
          {note && <span className={cn("ml-2", note.tone === "error" ? "text-danger" : "text-success")}>{note.text}</span>}
        </p>
      </div>
      <Select
        aria-label={`Emotion of ${clip.name}`}
        value={clip.emotion ?? "normal"}
        onChange={(e) => void save({ emotion: e.target.value as VoiceEmotion })}
        className="h-9 w-auto text-xs"
      >
        {VOICE_EMOTIONS.map((e) => (
          <option key={e.value} value={e.value}>
            {e.label}
          </option>
        ))}
      </Select>
      <Button
        size="sm"
        variant="ghost"
        disabled={working}
        aria-label={`Replace ${clip.name}`}
        icon={working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        onClick={async () => {
          const [file] = await pickAudioFiles(false);
          if (!file) return;
          setWorking(true);
          getAudioEngine().stopPreview();
          const res = await uploadAudioFile(file, { replaceId: clip.id, meta: { category: "voice", characterId: clip.characterId, emotion: clip.emotion } });
          setWorking(false);
          if (!res.ok) return setNote({ tone: "error", text: res.error });
          onChange(res.asset);
          setNote({ tone: "ok", text: "File replaced" });
        }}
      >
        <span className="hidden sm:inline">Replace</span>
      </Button>
      <ConfirmButton
        variant="ghost"
        icon={<Trash2 className="h-3.5 w-3.5" />}
        className="text-danger hover:bg-danger/10 hover:text-danger"
        title={`Delete "${clip.name}"?`}
        body="The recording is deleted permanently. Lines that used it pick another clip (or stay silent)."
        ariaLabel={`Delete ${clip.name}`}
        onConfirm={async () => {
          getAudioEngine().stopPreview();
          const res = await deleteAudioAction(clip.id);
          if (!res.ok) return setNote({ tone: "error", text: res.error });
          onGone();
        }}
      >
        <span className="hidden sm:inline">Delete</span>
      </ConfirmButton>
    </li>
  );
}

/** Plays what a line with the chosen emotion would sound like, using the same rules as the story player. */
function TestVoice({ characterId, clips, initial }: { characterId: string; clips: AudioAsset[]; initial: VoiceEmotion }) {
  const [emotion, setEmotion] = useState<VoiceEmotion | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const current = emotion ?? initial;
  const library = clips.map(toVoiceClip).filter((c): c is VoiceClip => !!c);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2.5" data-testid="test-voice">
      <Mic className="h-4 w-4 text-accent" aria-hidden />
      <label htmlFor="test-voice-emotion" className="text-sm text-ink">
        Test the voice
      </label>
      <Select id="test-voice-emotion" value={current} onChange={(e) => setEmotion(e.target.value as VoiceEmotion)} className="h-9 w-auto text-sm">
        {VOICE_EMOTIONS.map((e) => (
          <option key={e.value} value={e.value}>
            {e.label}
          </option>
        ))}
      </Select>
      <Button
        size="sm"
        variant="secondary"
        icon={<Volume2 className="h-3.5 w-3.5" />}
        data-sfx="none"
        onClick={() => {
          const engine = getAudioEngine();
          const picked = chooseVoiceClip(library, current, engine.recentVoiceClips(characterId));
          if (!picked) return setResult("No clips yet. Add some below.");
          engine.sayNow(picked.clip);
          setResult(
            picked.from === current
              ? `Played "${picked.clip.name}"`
              : `No ${voiceEmotionLabel(current).toLowerCase()} clips, so "${picked.clip.name}" (${voiceEmotionLabel(picked.from)}) played`,
          );
        }}
      >
        Play a line
      </Button>
      {result && (
        <span className="text-xs text-ink-muted" role="status" data-testid="test-voice-result">
          {result}
        </span>
      )}
    </div>
  );
}
