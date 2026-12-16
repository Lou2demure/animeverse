/**
 * Declarative field layout for the character creator. "advanced" fields only
 * show in advanced mode; guided mode keeps the essentials.
 */
export type FieldDef = {
  path: string;
  label: string;
  kind: "text" | "textarea" | "list" | "relationship";
  placeholder?: string;
  hint?: string;
  advanced?: boolean;
  suggestions?: readonly string[];
  rows?: number;
  maxItems?: number;
  /** Max characters per entry for list fields (must match the schema). */
  maxLength?: number;
  wide?: boolean;
};

export type SectionDef = {
  id: "basics" | "personality" | "background" | "behavior" | "relationship";
  title: string;
  kicker: string;
  description: string;
  fields: FieldDef[];
};

const TRAITS = ["kind", "proud", "shy", "stubborn", "cheerful", "sarcastic", "loyal", "curious", "cold", "reckless", "perfectionist", "playful"];

export const CHARACTER_SECTIONS: SectionDef[] = [
  {
    id: "basics",
    kicker: "Who they are",
    title: "Basics",
    description: "Name, look and role. The AI uses appearance text plus your reference images for artwork.",
    fields: [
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
    ],
  },
  {
    id: "personality",
    kicker: "How they think",
    title: "Personality",
    description: "Traits and inner life. Contradictions make characters feel real, so don't be afraid of flaws.",
    fields: [
      { path: "personality.traits", label: "Core traits", kind: "list", wide: true, suggestions: TRAITS },
      { path: "personality.temperament", label: "Temperament", kind: "textarea", wide: true, rows: 2, placeholder: "Composed in public, quick-tempered when alone with people she trusts." },
      { path: "personality.strengths", label: "Strengths", kind: "list" },
      { path: "personality.weaknesses", label: "Weaknesses", kind: "list" },
      { path: "personality.likes", label: "Likes", kind: "list" },
      { path: "personality.dislikes", label: "Dislikes", kind: "list" },
      { path: "personality.motivations", label: "Motivations", kind: "list" },
      { path: "personality.goals", label: "Goals", kind: "list" },
      { path: "personality.fears", label: "Fears", kind: "list", advanced: true },
      { path: "personality.habits", label: "Habits", kind: "list", advanced: true },
      { path: "personality.mannerisms", label: "Mannerisms", kind: "list", advanced: true },
      { path: "personality.secrets", label: "Secrets", kind: "list", wide: true, maxItems: 10, maxLength: 500, hint: "Hidden from the player. The AI keeps these until the story earns a reveal." },
      { path: "personality.emotionalTendencies", label: "Emotional tendencies", kind: "textarea", wide: true, rows: 2, advanced: true, placeholder: "Bottles things up, then lashes out; softens quickly when someone apologises sincerely." },
    ],
  },
  {
    id: "background",
    kicker: "Where they come from",
    title: "Background",
    description: "History shapes how they react. Keep it as short or as deep as you like.",
    fields: [
      { path: "background.biography", label: "Biography", kind: "textarea", wide: true, rows: 5 },
      { path: "background.currentCircumstances", label: "Current circumstances", kind: "textarea", wide: true, rows: 3 },
      { path: "background.childhood", label: "Childhood and history", kind: "textarea", wide: true, rows: 3, advanced: true },
      { path: "background.lifeEvents", label: "Important life events", kind: "list", wide: true, advanced: true, maxItems: 20, maxLength: 300 },
      { path: "background.existingRelationships", label: "Existing relationships", kind: "textarea", wide: true, rows: 3, advanced: true, placeholder: "Her older brother left the family business; she hasn't spoken to him in two years." },
      { path: "background.personalConflicts", label: "Personal conflicts", kind: "textarea", wide: true, rows: 3 },
    ],
  },
  {
    id: "behavior",
    kicker: "How they act",
    title: "Behaviour",
    description: "Voice and reactions. This is what makes dialogue sound like them and not like a chatbot.",
    fields: [
      { path: "behavior.speechStyle", label: "How they speak", kind: "textarea", wide: true, rows: 2, placeholder: "Formal and precise; drops honorifics only when flustered." },
      { path: "behavior.sampleLines", label: "Sample lines", kind: "list", wide: true, maxItems: 10, maxLength: 300, hint: "A few lines in their voice help the AI match it." },
      { path: "behavior.towardProtagonist", label: "Toward the protagonist", kind: "textarea", wide: true, rows: 2 },
      { path: "behavior.towardOthers", label: "Toward other characters", kind: "textarea", wide: true, rows: 2 },
      { path: "behavior.vocabulary", label: "Vocabulary and speech patterns", kind: "textarea", wide: true, rows: 2, advanced: true },
      { path: "behavior.reactions", label: "Reactions to situations", kind: "textarea", wide: true, rows: 3, advanced: true },
      { path: "behavior.affection", label: "Showing affection", kind: "textarea", rows: 2, advanced: true },
      { path: "behavior.anger", label: "Showing anger", kind: "textarea", rows: 2, advanced: true },
      { path: "behavior.sadness", label: "Showing sadness", kind: "textarea", rows: 2, advanced: true },
      { path: "behavior.jealousy", label: "Showing jealousy", kind: "textarea", rows: 2, advanced: true },
      { path: "behavior.otherNotes", label: "Other behaviour notes", kind: "textarea", wide: true, rows: 2, advanced: true },
    ],
  },
  {
    id: "relationship",
    kicker: "Where you stand",
    title: "Relationship",
    description: "The default starting relationship with your protagonist. Each scenario can override it.",
    fields: [
      { path: "defaultRelationship.type", label: "Starting relationship", kind: "relationship" },
      { path: "defaultRelationship.notes", label: "Details", kind: "textarea", wide: true, rows: 3, placeholder: "You met once at a summer camp years ago. She remembers; you don't." },
    ],
  },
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

/** All field definitions in on-screen order, with the section they live in. */
export function allFields(): (FieldDef & { section: SectionDef["id"] })[] {
  return CHARACTER_SECTIONS.flatMap((s) => s.fields.map((f) => ({ ...f, section: s.id })));
}

/** A plain-language summary for the save bar, naming what to fix. */
export function describeErrors(errors: Record<string, string>): string {
  const bad = allFields()
    .map((f) => ({ label: f.label, error: errorForField(f.path, errors) }))
    .filter((f): f is { label: string; error: string } => Boolean(f.error));
  const visualTraits = Object.keys(errors).some((k) => k.startsWith("extractedVisualTraits"));
  if (visualTraits) bad.push({ label: "Visual traits (Artwork tab)", error: "Please check these details." });
  if (bad.length === 0) return "Some details couldn't be saved. Please check the form.";
  if (bad.length === 1) return `${bad[0].label}: ${bad[0].error}`;
  return `Please fix ${bad.length} fields, starting with ${bad[0].label}: ${bad[0].error}`;
}
