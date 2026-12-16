"use client";

import { useId, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Chip-style list editor. Enter or comma adds an item; Backspace on an empty
 * input removes the last one. Suggestions render as quick-add chips. An entry
 * longer than maxLength stays in the box with a note instead of being cut off.
 */
export function ListInput({
  value,
  onChange,
  placeholder,
  suggestions = [],
  maxItems = 20,
  maxLength = 120,
  id,
  invalid,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  suggestions?: readonly string[];
  maxItems?: number;
  maxLength?: number;
  id?: string;
  invalid?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [tooLong, setTooLong] = useState<string | null>(null);
  const autoId = useId();
  const inputId = id ?? autoId;

  function add(raw: string) {
    const items = raw
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!items.length) return;
    const long = items.find((item) => item.length > maxLength);
    if (long) {
      setDraft(raw.replace(/,\s*$/, ""));
      setTooLong(`That's ${long.length} characters. Each entry can be up to ${maxLength}, so please shorten it.`);
      return;
    }
    setTooLong(null);
    const next = [...value];
    for (const item of items) {
      if (next.length >= maxItems) break;
      if (!next.some((v) => v.toLowerCase() === item.toLowerCase())) next.push(item);
    }
    onChange(next);
    setDraft("");
  }

  const unused = suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()));

  return (
    <div>
      <div
        className={cn(
          "flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border bg-bg-elevated/70 px-2 py-1.5 transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25",
          invalid || tooLong ? "border-danger" : "border-line",
        )}
      >
        {value.map((item) => (
          <span key={item} className="inline-flex items-center gap-1 rounded-full bg-accent-soft py-0.5 pl-2.5 pr-1 text-xs text-ink">
            {item}
            <button
              type="button"
              onClick={() => onChange(value.filter((v) => v !== item))}
              className="rounded-full p-0.5 text-ink-muted hover:bg-accent/20 hover:text-ink"
              aria-label={`Remove ${item}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          id={inputId}
          value={draft}
          onChange={(e) => {
            const v = e.target.value;
            if (tooLong) setTooLong(null);
            if (v.includes(",")) add(v);
            else setDraft(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(draft);
            } else if (e.key === "Backspace" && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => add(draft)}
          placeholder={value.length ? "" : placeholder}
          disabled={value.length >= maxItems}
          aria-invalid={invalid || Boolean(tooLong)}
          className="min-w-[8rem] flex-1 bg-transparent px-1.5 py-1 text-sm text-ink placeholder:text-ink-faint focus:outline-none"
        />
      </div>
      {tooLong && (
        <p className="mt-1.5 text-xs text-danger" role="alert">
          {tooLong}
        </p>
      )}
      {unused.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {unused.slice(0, 12).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              className="rounded-full border border-dashed border-line-strong px-2.5 py-0.5 text-xs text-ink-muted transition hover:border-accent hover:text-accent"
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
