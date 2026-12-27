/**
 * Declarative field layout for the character form. "advanced" fields stay
 * tucked away until asked for (or already filled in).
 */
export type FieldDef = {
  path: string;
  label: string;
  kind: "text" | "textarea" | "list";
  placeholder?: string;
  hint?: string;
  advanced?: boolean;
  rows?: number;
  maxItems?: number;
  /** Max characters per entry for list fields (must match the schema). */
  maxLength?: number;
  wide?: boolean;
};

export const CHARACTER_FIELDS: FieldDef[] = [
  { path: "name", label: "Name", kind: "text", placeholder: "Hikari Tsukishiro" },
  { path: "tagline", label: "One-line hook", kind: "text", placeholder: "The perfect student council president, with a secret", hint: "Shown on the character card." },
  { path: "age", label: "Age", kind: "text", placeholder: "17" },
  { path: "gender", label: "Gender (optional)", kind: "text", placeholder: "Female" },
  { path: "occupation", label: "Occupation or role", kind: "text", placeholder: "Student council president" },
  { path: "species", label: "Species or type", kind: "text", placeholder: "Human", advanced: true },
  { path: "appearance", label: "Appearance", kind: "textarea", wide: true, rows: 4, placeholder: "Long silver hair tied with a black ribbon, violet eyes, tall, always in a neatly pressed uniform…" },
  { path: "identifyingDetails", label: "Other identifying details", kind: "textarea", wide: true, rows: 2, advanced: true, placeholder: "A small scar on her left palm; always carries a fountain pen." },
  { path: "tags", label: "Tags", kind: "list", wide: true, maxItems: 12, maxLength: 80, placeholder: "Add tags to organise your library", hint: "Use tags to group characters, e.g. by series or world." },
  { path: "folder", label: "Folder", kind: "text", advanced: true, placeholder: "Academy cast" },
];

export function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o == null ? undefined : (o as Record<string, unknown>)[k]), obj);
}

export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split(".");
  const copy = structuredClone(obj) as Record<string, unknown>;
  let cur = copy;
  for (const k of keys.slice(0, -1)) {
    cur[k] = { ...(cur[k] as Record<string, unknown>) };
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys.at(-1)!] = value;
  return copy as T;
}

/**
 * The error for one field. Server errors can point inside a field (for
 * example "tags.0" for the first tag), so those count for the field too.
 */
export function errorForField(path: string, errors: Record<string, string>): string | undefined {
  if (errors[path]) return errors[path];
  const key = Object.keys(errors).find((k) => k.startsWith(`${path}.`));
  return key ? errors[key] : undefined;
}

/** A plain-language summary for the save bar, naming what to fix. */
export function describeErrors(errors: Record<string, string>): string {
  const bad = CHARACTER_FIELDS
    .map((f) => ({ label: f.label, error: errorForField(f.path, errors) }))
    .filter((f): f is { label: string; error: string } => Boolean(f.error));
  const visualTraits = Object.keys(errors).some((k) => k.startsWith("extractedVisualTraits"));
  if (visualTraits) bad.push({ label: "Visual traits (Artwork tab)", error: "Please check these details." });
  if (bad.length === 0) return "Some details couldn't be saved. Please check the form.";
  if (bad.length === 1) return `${bad[0].label}: ${bad[0].error}`;
  return `Please fix ${bad.length} fields, starting with ${bad[0].label}: ${bad[0].error}`;
}
