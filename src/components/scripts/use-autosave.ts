"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useUnsavedGuard } from "@/components/forms/use-unsaved-guard";
import { saveScriptAction } from "@/lib/scripts/actions";
import { scriptInputSchema, type ScriptInput } from "@/lib/scripts/format";
import { rememberSaved } from "./saved-scripts";

const SAVE_AFTER_MS = 800;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000];

export type SaveStatus =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  /** Another tab or device saved this story in the meantime. */
  | { kind: "conflict" };

const backupKey = (scriptId: string) => `animeverse:unsaved-story:${scriptId}`;
type Backup = { revision: number; value: ScriptInput };

/** Unsaved work left in this browser by an earlier visit (a crash, a closed tab, no connection). */
export function readBackup(scriptId: string): Backup | null {
  try {
    const raw = localStorage.getItem(backupKey(scriptId));
    if (!raw) return null;
    const b = JSON.parse(raw) as Backup;
    const value = scriptInputSchema.safeParse(b.value);
    return value.success && Number.isInteger(b.revision) ? { revision: b.revision, value: value.data } : null;
  } catch {
    return null;
  }
}

export function clearBackup(scriptId: string) {
  try {
    localStorage.removeItem(backupKey(scriptId));
  } catch {}
}

function writeBackup(scriptId: string, b: Backup) {
  try {
    localStorage.setItem(backupKey(scriptId), JSON.stringify(b));
  } catch {
    // Storage full or blocked: the server save is still on its way.
  }
}

/**
 * Saves the story shortly after every change. One save runs at a time and
 * always sends the latest version. Until a save is confirmed the work is also
 * kept in this browser, failed saves are retried, and a save never overwrites
 * a version from somewhere else without asking.
 *
 * `doc` is compared by identity, so pass a new object for every change.
 */
export function useAutosave({ scriptId, initialRevision, doc, toInput }: { scriptId: string; initialRevision: number; doc: object; toInput: () => ScriptInput }) {
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved" });
  const [savedDoc, setSavedDoc] = useState(doc);
  const dirty = doc !== savedDoc;

  const [editorId] = useState(() => crypto.randomUUID());
  const revision = useRef(initialRevision);
  const inflight = useRef<Promise<boolean> | null>(null);
  const failures = useRef(0);
  const blocked = useRef(false);
  const latest = useRef({ doc, toInput, savedDoc });
  useEffect(() => {
    latest.current = { ...latest.current, doc, toInput };
  });

  /** Saves until the server has the latest version. Resolves to false if it couldn't. */
  const saveNow = useCallback((): Promise<boolean> => {
    if (inflight.current) return inflight.current;
    const run = async (): Promise<boolean> => {
      let adopted = false;
      while (latest.current.doc !== latest.current.savedDoc) {
        if (blocked.current) return false;
        const sending = latest.current.doc;
        const input = latest.current.toInput();
        setStatus({ kind: "saving" });
        let res: Awaited<ReturnType<typeof saveScriptAction>>;
        try {
          res = await saveScriptAction(scriptId, revision.current, editorId, input);
        } catch {
          res = { ok: false, error: "Can’t reach the server. Your work is kept in this browser." };
        }
        if (!res.ok) {
          failures.current++;
          writeBackup(scriptId, { revision: revision.current, value: input });
          setStatus({ kind: "error", message: res.error });
          return false;
        }
        const saved = res.data;
        if (!saved.ok) {
          // Our own last save arrived but its answer was lost: carry on from there.
          if (saved.sameEditor && !adopted) {
            adopted = true;
            revision.current = saved.revision;
            continue;
          }
          blocked.current = true;
          writeBackup(scriptId, { revision: revision.current, value: input });
          setStatus({ kind: "conflict" });
          return false;
        }
        failures.current = 0;
        revision.current = saved.revision;
        latest.current.savedDoc = sending;
        setSavedDoc(sending);
        rememberSaved(scriptId, saved.revision, input);
        if (latest.current.doc === sending) clearBackup(scriptId);
        // Still typing: breathe between saves instead of sending every keystroke.
        else await new Promise((r) => setTimeout(r, SAVE_AFTER_MS));
      }
      setStatus({ kind: "saved" });
      return true;
    };
    inflight.current = run().finally(() => {
      inflight.current = null;
    });
    return inflight.current;
  }, [scriptId, editorId]);

  // Save shortly after typing stops.
  useEffect(() => {
    if (!dirty || blocked.current) return;
    const t = setTimeout(() => {
      writeBackup(scriptId, { revision: revision.current, value: latest.current.toInput() });
      void saveNow();
    }, SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [doc, dirty, saveNow, scriptId]);

  // Retry a failed save by itself, and right away when the connection returns.
  useEffect(() => {
    if (status.kind !== "error") return;
    const t = setTimeout(() => void saveNow(), RETRY_MS[Math.min(failures.current, RETRY_MS.length) - 1] ?? RETRY_MS[0]);
    const online = () => void saveNow();
    window.addEventListener("online", online);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", online);
    };
  }, [status, saveNow]);

  // Leaving: save at once when the tab is hidden (phones often never come back) or the editor closes.
  useEffect(() => {
    const flush = () => {
      if (latest.current.doc === latest.current.savedDoc) return;
      writeBackup(scriptId, { revision: revision.current, value: latest.current.toInput() });
      void saveNow();
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [saveNow, scriptId]);

  useUnsavedGuard(dirty);

  /** After a conflict: keep this version, replacing the other one. */
  const keepMine = useCallback(async () => {
    blocked.current = false;
    // Ask for the current revision by saving from a stale one, then save over it.
    const res = await saveScriptAction(scriptId, 0, editorId, latest.current.toInput()).catch(() => null);
    if (res?.ok && !res.data.ok) revision.current = res.data.revision;
    return saveNow();
  }, [saveNow, scriptId, editorId]);

  return { status: dirty && status.kind === "saved" ? ({ kind: "saving" } as const) : status, dirty, saveNow, keepMine };
}
