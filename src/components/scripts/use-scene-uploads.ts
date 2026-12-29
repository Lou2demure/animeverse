"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { uploadAsset } from "@/lib/assets/client-upload";
import { checkImportable } from "@/lib/assets/image-import";
import type { Illustration } from "@/lib/data/schemas";
import { startFor } from "@/lib/scripts/arrange";

/** An image on its way to a scene. It shows on the canvas from the moment it is pasted, dropped or chosen. */
export type SceneUpload = {
  /** The id it will have on the scene. */
  id: string;
  sceneId: string;
  name: string;
  file: File;
  /** The file on this computer, shown until the stored one is there. */
  url: string;
  aspect: number;
  x: number;
  y: number;
  height: number;
  /** Takes the place of this object instead of being added. */
  replaces?: string;
  error: string | null;
};
export type AddFiles = (files: File[], opts?: { at?: { x: number; y: number }; pasted?: boolean; replaces?: string; /** What is on the scene already, so that nothing lands exactly on top of it. */ taken?: { x: number; y: number }[] }) => Promise<string[]>;

/** What browsers call a pasted picture that isn't a file. */
const GENERIC = /^(image\.\w+)?$/i;

const shapeOf = (url: string) =>
  new Promise<number | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalHeight ? img.naturalWidth / img.naturalHeight : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });

const plain = (file: File) => file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 80) || "Image";

/**
 * Uploads images straight onto a scene. Lives in the editor rather than on
 * the canvas, so an upload finishes even when another scene is opened.
 */
export function useSceneUploads(known: { name: string }[], onDone: (upload: SceneUpload, art: Illustration) => void) {
  const [uploads, setUploads] = useState<SceneUpload[]>([]);
  const done = useRef(onDone);
  const names = useRef(known);
  /** Pasted images have no name of their own: number them. */
  const pastedSoFar = useRef(0);
  useEffect(() => {
    done.current = onDone;
    names.current = known;
  });
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  /** One at a time, so the same image pasted twice is found by the second upload. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const forget = useCallback((id: string) => {
    setUploads((list) => list.filter((u) => u.id !== id));
  }, []);

  const send = useCallback(
    (u: SceneUpload) => {
      setUploads((list) => (list.some((x) => x.id === u.id) ? list.map((x) => (x.id === u.id ? { ...x, error: null } : x)) : [...list, u]));
      queue.current = queue.current.then(async () => {
        const res = await uploadAsset({ file: u.file, target: "object", meta: { name: u.name } });
        if (!res.ok) return setUploads((list) => list.map((x) => (x.id === u.id ? { ...x, error: res.error } : x)));
        done.current(u, res.asset as Illustration);
        forget(u.id);
      });
    },
    [forget],
  );

  const add = useCallback(
    async (sceneId: string, files: File[], { at, pasted, replaces, taken = [] }: NonNullable<Parameters<AddFiles>[1]> = {}): Promise<string[]> => {
      const ids: string[] = [];
      const spots = [...taken];
      for (const file of replaces ? files.slice(0, 1) : files) {
        let name = plain(file);
        if (pasted && GENERIC.test(file.name)) {
          pastedSoFar.current = Math.max(pastedSoFar.current, ...names.current.map((k) => Number(/^Pasted image (\d+)$/.exec(k.name)?.[1] ?? 0))) + 1;
          name = `Pasted image ${pastedSoFar.current}`;
        }
        const url = URL.createObjectURL(file);
        urls.current.add(url);
        const check = checkImportable(file);
        const aspect = check.ok ? await shapeOf(url) : null;
        const start = startFor(aspect ?? 1);
        const spot = { x: at?.x ?? start.x, y: at?.y ?? start.y };
        while (spots.some((t) => Math.abs(t.x - spot.x) < 2 && Math.abs(t.y - spot.y) < 2) && spot.x < 96) {
          spot.x += 4;
          spot.y = Math.min(100, spot.y + 4);
        }
        spots.push(spot);
        const u: SceneUpload = {
          id: crypto.randomUUID(),
          sceneId,
          name,
          file,
          url,
          aspect: aspect ?? 1,
          ...start,
          ...spot,
          ...(replaces ? { replaces } : {}),
          error: !check.ok ? check.reason : aspect === null ? "This image can’t be opened. It may be damaged." : null,
        };
        if (u.error) setUploads((list) => [...list, u]);
        else {
          ids.push(u.id);
          send(u);
        }
      }
      return ids;
    },
    [send],
  );

  return { uploads, add, retry: send, dismiss: forget };
}
