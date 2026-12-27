"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { StoryCover } from "@/components/library/story-cover";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { pickFiles, uploadAsset } from "@/lib/assets/client-upload";
import { removeScriptThumbnailAction } from "@/lib/scripts/actions";

/**
 * The story's thumbnail in the editor: shown exactly as the story cards crop
 * it, with upload, replace and remove. It is saved with the story right
 * away, apart from the script's autosave, so it can't conflict with writing.
 */
export function ThumbnailEditor({ scriptId, initialPath }: { scriptId: string; initialPath: string | null }) {
  const router = useRouter();
  const [path, setPath] = useState(initialPath);
  const [given, setGiven] = useState(initialPath);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");

  // The page's data was refreshed, perhaps after a change in another tab.
  if (given !== initialPath) {
    setGiven(initialPath);
    setPath(initialPath);
  }

  const done = (next: string | null, message: string) => {
    setPath(next);
    setNote(message);
    router.refresh(); // so the story lists, and Back to this page, show it too
  };

  const upload = async () => {
    const [file] = await pickFiles(false);
    if (!file) return;
    setBusy("upload");
    setError(null);
    setNote("");
    const res = await uploadAsset({ file, target: "story", storyId: scriptId });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    done((res.asset as { thumbnailPath: string }).thumbnailPath, path ? "Thumbnail replaced." : "Thumbnail saved.");
  };

  const remove = async () => {
    setBusy("remove");
    setError(null);
    setNote("");
    const res = await removeScriptThumbnailAction(scriptId).catch(() => ({ ok: false as const, error: "Can’t reach the server. Check your connection and try again." }));
    setBusy(null);
    if (!res.ok) return setError(res.error);
    done(null, "Thumbnail removed.");
  };

  return (
    <div role="group" aria-label="Story thumbnail" className="order-last grid content-start gap-2 md:order-none" data-testid="thumbnail-editor">
      <p className="block text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Thumbnail</p>
      <div className="relative max-w-56 overflow-hidden rounded-xl border border-line">
        <StoryCover id={scriptId} thumbnailPath={path} />
        {busy && (
          <span className="absolute inset-0 grid place-items-center bg-black/50 text-white">
            <Loader2 className="h-6 w-6 animate-spin" aria-hidden />
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!!busy} icon={path ? <RefreshCw className="h-3.5 w-3.5" /> : <ImagePlus className="h-3.5 w-3.5" />} onClick={upload}>
          {busy === "upload" ? "Uploading…" : path ? "Replace" : "Upload thumbnail"}
        </Button>
        {path && (
          <ConfirmButton
            variant="ghost"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            title="Remove the thumbnail?"
            body="The story shows the default picture instead. You can upload another one at any time."
            confirmLabel="Remove"
            disabled={!!busy}
            onConfirm={remove}
          >
            Remove
          </ConfirmButton>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : (
        <p role="status" className="text-xs text-ink-muted">
          {note || "PNG, JPG or WebP. Shown on your story cards."}
        </p>
      )}
    </div>
  );
}
