"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { CharacterCard } from "@/components/library/cards";
import { Input, Select } from "@/components/ui/field";
import type { CharacterSummary } from "@/lib/data/types";

/** Client-side search and filter over the user's character library. */
export function CharacterLibrary({ characters }: { characters: CharacterSummary[] }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const groups = useMemo(() => {
    const folders = [...new Set(characters.map((c) => c.folder).filter(Boolean))] as string[];
    const tags = [...new Set(characters.flatMap((c) => c.tags))];
    return { folders: folders.sort(), tags: tags.sort() };
  }, [characters]);

  const shown = characters.filter((c) => {
    const needle = q.trim().toLowerCase();
    const matchesQ =
      !needle || [c.name, c.tagline, c.occupation ?? "", ...c.tags].some((s) => s.toLowerCase().includes(needle));
    const matchesGroup =
      !group || (group.startsWith("folder:") ? c.folder === group.slice(7) : c.tags.includes(group.slice(4)));
    return matchesQ && matchesGroup;
  });

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <Input aria-label="Search characters" placeholder="Search by name, role or tag" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
        </div>
        {(groups.folders.length > 0 || groups.tags.length > 0) && (
          <Select aria-label="Filter by folder or tag" value={group} onChange={(e) => setGroup(e.target.value)} className="sm:w-56">
            <option value="">All characters</option>
            {groups.folders.length > 0 && (
              <optgroup label="Folders">
                {groups.folders.map((f) => (
                  <option key={f} value={`folder:${f}`}>
                    {f}
                  </option>
                ))}
              </optgroup>
            )}
            {groups.tags.length > 0 && (
              <optgroup label="Tags">
                {groups.tags.map((t) => (
                  <option key={t} value={`tag:${t}`}>
                    {t}
                  </option>
                ))}
              </optgroup>
            )}
          </Select>
        )}
      </div>
      {shown.length ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((c) => (
            <CharacterCard key={c.id} character={c} />
          ))}
        </div>
      ) : (
        <p className="py-10 text-center text-sm text-ink-muted">No characters match.</p>
      )}
    </div>
  );
}
