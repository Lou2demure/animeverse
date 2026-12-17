"use client";

import { useState, useTransition } from "react";
import { Bookmark, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { deleteStorySaveAction, loadStorySaveAction, saveStoryPointAction } from "@/lib/story/actions";
import { MAX_SAVES } from "@/lib/story/types";
import type { PlayView } from "@/lib/story/view";
import { relativeTime } from "@/lib/utils/cn";

/**
 * Save slots: name the current point and come back to it later. Loading a
 * save opens a copy of the story from that turn, so nothing is overwritten.
 */
export function SavesModal({ open, onClose, view }: { open: boolean; onClose: () => void; view: PlayView }) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, startTransition] = useTransition();
  const { turn, status } = view.session;
  const canSave = status === "active" && turn >= 1 && view.saves.length < MAX_SAVES;

  function run(fn: () => Promise<{ ok: boolean; error?: string } | undefined>, done?: string) {
    setMessage(null);
    startTransition(async () => {
      const res = await fn();
      if (res && !res.ok) setMessage({ text: res.error ?? "Something went wrong.", error: true });
      else if (done) setMessage({ text: done, error: false });
    });
  }

  return (
    <Modal open={open} onClose={onClose} title="Saves" className="w-[min(96vw,640px)]">
      <div className="grid gap-5 p-6" data-testid="saves">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim() || `Turn ${turn}`;
            run(() => saveStoryPointAction(view.session.id, n), `Saved as “${n}”.`);
            setName("");
          }}
        >
          <Field label="Save name" htmlFor="save-name" className="min-w-48 flex-1">
            <Input
              id="save-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder={`Turn ${turn}`}
              disabled={!canSave || pending}
            />
          </Field>
          <Button type="submit" icon={<Bookmark className="h-4 w-4" />} disabled={!canSave || pending} data-sfx="save">
            Save this point
          </Button>
        </form>
        <p className="-mt-3 text-xs text-ink-faint">
          {status !== "active"
            ? "This story has ended. Load an earlier save to play on from there."
            : turn < 1
              ? "Begin the story to save."
              : view.saves.length >= MAX_SAVES
                ? `You have ${MAX_SAVES} saves. Delete one to make room.`
                : "Loading a save opens a copy of the story from that point. This story stays as it is."}
        </p>
        {message && (
          <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-danger" : "text-sm text-success"}>
            {message.text}
          </p>
        )}
        {view.saves.length ? (
          <ul className="grid gap-2">
            {view.saves.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3" data-testid="save-slot">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink">{s.name}</p>
                  <p className="text-xs text-ink-faint">
                    Turn {s.turn} · {relativeTime(s.createdAt)}
                  </p>
                  {s.preview && <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{s.preview}</p>}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending || (s.turn === turn && status === "active")}
                  onClick={() => run(() => loadStorySaveAction(view.session.id, s.id))}
                  data-sfx="load"
                  aria-label={`Load ${s.name}`}
                  title={s.turn === turn && status === "active" ? "You're at this point now" : undefined}
                >
                  Load
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 className="h-4 w-4" />}
                  disabled={pending}
                  onClick={() => run(() => deleteStorySaveAction(view.session.id, s.id))}
                  aria-label={`Delete ${s.name}`}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-faint">No saves yet.</p>
        )}
      </div>
    </Modal>
  );
}
