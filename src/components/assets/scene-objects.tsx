"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { deleteLibraryAssetAction, saveObjectToLibraryAction } from "@/lib/assets/actions";
import type { ActionResult } from "@/lib/utils/action-result";

const FIRST = 24;

/** Images that were put straight onto a scene and never saved to the library: save them there, or delete them. */
export function SceneObjects({ objects }: { objects: { id: string; name: string; thumb: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const run = (action: () => Promise<ActionResult>) =>
    start(async () => {
      const res = await action().catch(() => ({ ok: false as const, error: "Can’t reach the server. Check your connection and try again." }));
      setError(res.ok ? null : res.error);
      if (res.ok) router.refresh();
    });
  return (
    <section className="mt-10 border-t border-line pt-6" data-testid="scene-objects">
      <h2 className="font-display text-xl text-ink">Used only on scenes</h2>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-ink-muted">Images you pasted or uploaded straight onto a scene. Save one to your library to use it in other scenes and stories.</p>
      {error && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
        {(all ? objects : objects.slice(0, FIRST)).map((o) => (
          <li key={o.id} className="overflow-hidden rounded-xl border border-line" data-testid="scene-object">
            <AssetImage src={o.thumb} alt="" fit="contain" className="aspect-video w-full bg-black/30" />
            <p className="truncate px-2.5 pt-2 text-xs text-ink">{o.name}</p>
            <div className="flex items-center justify-between p-1">
              <Button size="sm" variant="ghost" className="!px-2" disabled={pending} icon={<BookmarkPlus className="h-4 w-4" />} aria-label={`Save ${o.name} to library`} onClick={() => run(() => saveObjectToLibraryAction(o.id))}>
                Save
              </Button>
              <ConfirmButton
                variant="ghost"
                className="!px-2"
                icon={<Trash2 className="h-4 w-4" />}
                title={`Delete “${o.name}”?`}
                body="It also disappears from every scene it is on. This can't be undone."
                ariaLabel={`Delete ${o.name}`}
                onConfirm={() => run(() => deleteLibraryAssetAction("illustration", o.id))}
              >
                {null}
              </ConfirmButton>
            </div>
          </li>
        ))}
      </ul>
      {!all && objects.length > FIRST && (
        <Button size="sm" variant="secondary" className="mt-4" onClick={() => setAll(true)}>
          Show all {objects.length}
        </Button>
      )}
    </section>
  );
}
