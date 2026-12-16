"use client";

import { Eye } from "lucide-react";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import type { VisualTraits } from "@/lib/data/schemas";

const FIELDS: { key: Exclude<keyof VisualTraits, "summary">; label: string; placeholder: string }[] = [
  { key: "hair", label: "Hair", placeholder: "Waist-length silver, black ribbon" },
  { key: "eyes", label: "Eyes", placeholder: "Violet, sharp" },
  { key: "build", label: "Build", placeholder: "Tall, slender" },
  { key: "outfit", label: "Usual outfit", placeholder: "Navy academy blazer, armband" },
  { key: "accessories", label: "Accessories", placeholder: "Fountain pen, silver hairpin" },
  { key: "palette", label: "Colour palette", placeholder: "Silver, navy, violet" },
];

/**
 * Visual consistency notes used for artwork generation. Separate from the
 * character's appearance text; image analysis can fill it in, and the user
 * can always edit or clear it.
 */
export function VisualTraitsEditor({ value, onChange }: { value: VisualTraits; onChange: (v: VisualTraits) => void }) {
  const set = (k: keyof VisualTraits, v: string) => onChange({ ...value, [k]: v });
  return (
    <Panel className="p-6 sm:p-8">
      <div className="mb-5 flex items-start gap-3">
        <Eye className="mt-1 h-5 w-5 shrink-0 text-accent" />
        <div>
          <h3 className="font-display text-xl font-semibold">Visual consistency notes</h3>
          <p className="mt-1 text-sm text-ink-muted">
            What generated artwork must keep the same. You can fill these from an image analysis, but they never replace
            your own appearance description, and you can edit them freely.
          </p>
        </div>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Summary" htmlFor="vt-summary" className="sm:col-span-2">
          <Textarea id="vt-summary" rows={3} className="min-h-0" value={value.summary} onChange={(e) => set("summary", e.target.value)} />
        </Field>
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} htmlFor={`vt-${f.key}`}>
            <Input id={`vt-${f.key}`} value={value[f.key]} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
          </Field>
        ))}
      </div>
    </Panel>
  );
}
