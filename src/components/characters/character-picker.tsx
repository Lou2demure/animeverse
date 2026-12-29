"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, UserRoundPlus } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { pickFiles, uploadAsset } from "@/lib/assets/client-upload";
import { checkImportable } from "@/lib/assets/image-import";
import type { CharacterImage } from "@/lib/data/schemas";
import { quickCreateCharacterAction } from "@/lib/scripts/actions";
import { cn } from "@/lib/utils/cn";
import { thumbUrl } from "@/lib/visuals/urls";

export type PickableCharacter = { id: string; name: string; /** Their default artwork. */ src: string | null };

/**
 * Chooses the characters of a story from the user's library, with a way to
 * add a new one on the spot (a name is enough). Used when creating a story
 * and in its editor.
 */
export function CharacterPicker({
  characters,
  selected,
  onChange,
  onCreated,
}: {
  characters: PickableCharacter[];
  selected: string[];
  onChange: (ids: string[]) => void;
  /** A new character was made here. It is selected already. */
  onCreated: (c: PickableCharacter) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? characters.filter((c) => c.name.toLowerCase().includes(q)) : characters;
  const adding = creating || !characters.length;
  return (
    <div className="grid gap-4" data-testid="character-picker">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-ink-muted" role="status">
          {selected.length ? `${selected.length} selected` : characters.length ? "Nobody selected yet" : "You have no characters yet. Create your first one here."}
        </p>
        {characters.length > 8 && <Input aria-label="Search characters" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="!h-9 !w-44" />}
        {!adding && (
          <Button size="sm" variant="secondary" className="ml-auto" icon={<UserRoundPlus className="h-4 w-4" />} onClick={() => setCreating(true)}>
            New character
          </Button>
        )}
      </div>
      {adding && (
        <QuickCharacter
          onCancel={characters.length ? () => setCreating(false) : undefined}
          onCreated={(c) => {
            onCreated(c);
            onChange([...selected, c.id]);
            setCreating(false);
          }}
        />
      )}
      {shown.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {shown.map((c) => {
            const on = selected.includes(c.id);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange(on ? selected.filter((x) => x !== c.id) : [...selected, c.id])}
                  className={cn("group relative block w-full overflow-hidden rounded-2xl border text-left transition", on ? "border-accent ring-2 ring-accent/50" : "border-line hover:border-line-strong")}
                  data-testid="pick-character"
                >
                  <span className="relative block aspect-[4/5] bg-gradient-to-b from-violet/30 to-accent/20">
                    <AssetImage
                      src={c.src}
                      alt=""
                      className="absolute inset-0 h-full w-full object-top"
                      fallback={<span className="absolute inset-0 grid place-items-center font-display text-5xl text-white/70">{c.name.slice(0, 1)}</span>}
                    />
                    <span className={cn("absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border transition", on ? "border-accent bg-accent text-accent-ink" : "border-white/60 bg-black/40")} aria-hidden>
                      {on && <Check className="h-4 w-4" />}
                    </span>
                    <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/85 to-transparent px-3 pb-2.5 pt-10 font-display text-base font-semibold text-white">{c.name}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {q && !shown.length && <p className="text-sm text-ink-muted">No character matches that search.</p>}
    </div>
  );
}

function QuickCharacter({ onCreated, onCancel }: { onCreated: (c: PickableCharacter) => void; onCancel?: () => void }) {
  const [name, setName] = useState("");
  const [art, setArt] = useState<{ file: File; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Made already, but its picture didn't arrive: trying again must not make a second character. */
  const [made, setMade] = useState<string | null>(null);
  const url = useRef<string | null>(null);
  useEffect(() => () => (url.current ? URL.revokeObjectURL(url.current) : undefined), []);

  const choose = async () => {
    const [file] = await pickFiles(false);
    if (!file) return;
    const check = checkImportable(file);
    if (!check.ok) return setError(check.reason);
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(file);
    setError(null);
    setArt({ file, url: url.current });
  };

  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    let id = made;
    if (!id) {
      const res = await quickCreateCharacterAction(name).catch(() => ({ ok: false as const, error: "Can’t reach the server. Check your connection and try again." }));
      if (!res.ok) {
        setBusy(false);
        return setError(res.error);
      }
      id = res.data.id;
      setMade(id);
    }
    let src: string | null = null;
    if (art) {
      const up = await uploadAsset({ file: art.file, target: "character", characterId: id });
      if (!up.ok) {
        setBusy(false);
        return setError(`${name.trim()} was created, but the picture wasn’t added: ${up.error} Try again, or remove the picture to continue.`);
      }
      src = thumbUrl("character-images", up.asset as CharacterImage);
    }
    onCreated({ id, name: name.trim(), src });
  };

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-bg-elevated/50 p-4" role="group" aria-label="New character" data-testid="quick-character">
      <button
        type="button"
        onClick={art ? () => setArt(null) : choose}
        aria-label={art ? "Remove the picture" : "Choose a picture"}
        className="relative grid h-24 w-20 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-line-strong text-ink-muted transition hover:border-accent hover:text-ink"
      >
        {art ? (
          // eslint-disable-next-line @next/next/no-img-element -- local preview of a file that isn't uploaded yet
          <img src={art.url} alt="" className="absolute inset-0 h-full w-full object-cover object-top" />
        ) : (
          <span className="grid justify-items-center gap-1 text-[11px]">
            <ImagePlus className="h-5 w-5" aria-hidden /> Picture
          </span>
        )}
      </button>
      <div className="grid min-w-0 flex-1 basis-56 gap-2">
        <label htmlFor="quick-name" className="text-sm text-ink">
          Name
        </label>
        <Input
          id="quick-name"
          value={name}
          maxLength={80}
          disabled={!!made}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void create();
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={create} disabled={!name.trim() || busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined}>
            {busy ? "Creating…" : made ? "Try again" : "Create character"}
          </Button>
          {onCancel && !made && (
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          )}
          <span className="text-xs text-ink-faint">The picture is optional. Add more expressions later under Characters.</span>
        </div>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
