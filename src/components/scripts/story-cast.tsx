"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UsersRound } from "lucide-react";
import { CharacterPicker, type PickableCharacter } from "@/components/characters/character-picker";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { defaultImage } from "@/lib/scripts/compile";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { Portrait } from "./pickers";

const FACES = 8;

/** The story's characters in the editor: who can be chosen as a speaker, and a way to change that. */
export function StoryCast({ characters, castIds, onChange }: { characters: VisualCatalog["characters"]; castIds: string[]; onChange: (ids: string[]) => void }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Made in this window; the page's own list has them after its next refresh.
  const [made, setMade] = useState<PickableCharacter[]>([]);
  const known = new Set(characters.map((c) => c.id));
  const all: PickableCharacter[] = [...made.filter((c) => !known.has(c.id)), ...characters.map((c) => ({ id: c.id, name: c.name, src: defaultImage(c.images)?.thumb ?? null }))];
  const cast = castIds.flatMap((id) => all.find((c) => c.id === id) ?? []);
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <div role="group" aria-label="Characters in this story" data-testid="story-cast">
      <p className="mb-1.5 text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Characters</p>
      <div className="flex flex-wrap items-center gap-3">
        {cast.length > 0 ? (
          <ul className="flex flex-wrap items-center gap-2">
            {cast.slice(0, FACES).map((c) => (
              <li key={c.id} className="inline-flex max-w-[10rem] items-center gap-2 rounded-full border border-line py-1 pl-1 pr-3 text-xs text-ink">
                <Portrait src={c.src} name={c.name} className="h-6 w-6 rounded-full" />
                <span className="truncate">{c.name}</span>
              </li>
            ))}
            {cast.length > FACES && <li className="text-xs text-ink-muted">and {cast.length - FACES} more</li>}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">Add characters to write dialogue. Narration and player lines work without any.</p>
        )}
        <Button
          size="sm"
          variant="secondary"
          icon={<UsersRound className="h-4 w-4" />}
          onClick={() => {
            setPicked(castIds);
            setOpen(true);
          }}
        >
          {cast.length ? "Change characters" : "Add characters"}
        </Button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Characters in this story">
        <div className="grid gap-4 p-5">
          <CharacterPicker
            characters={all}
            selected={picked}
            onChange={setPicked}
            onCreated={(c) => {
              setMade((m) => [...m, c]);
              router.refresh();
            }}
          />
          <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-strong px-5 py-3">
            <p className="mr-auto text-xs text-ink-muted">Taking someone out keeps the lines they already have.</p>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                onChange(picked);
                setOpen(false);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
