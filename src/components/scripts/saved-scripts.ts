"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { ScriptInput } from "@/lib/scripts/format";

/**
 * The last version of each script saved from this browser tab. The browser's
 * Back button can bring back a page as it was loaded, before those saves;
 * the editor and player check here so an old copy is never shown or edited.
 */
const saved = new Map<string, { revision: number; value: ScriptInput }>();

export function rememberSaved(scriptId: string, revision: number, value: ScriptInput) {
  saved.set(scriptId, { revision, value });
}

export function newerSaved(scriptId: string, revision: number) {
  const s = saved.get(scriptId);
  return s && s.revision > revision ? s : null;
}

/** Reloads the page's data when this tab has saved something newer than what the page was given. */
export function useFreshScript(scriptId: string, revision: number) {
  const router = useRouter();
  useEffect(() => {
    if (newerSaved(scriptId, revision)) router.refresh();
  }, [scriptId, revision, router]);
}
