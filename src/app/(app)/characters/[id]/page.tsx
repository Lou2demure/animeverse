import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { CharacterActions } from "@/components/characters/character-actions";
import { Badge, Panel } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { IMAGE_CATEGORIES, RELATIONSHIP_TYPES, type Character } from "@/lib/data/schemas";

export const metadata: Metadata = { title: "Character" };

export default async function CharacterProfilePage({ params }: PageProps<"/characters/[id]">) {
  const { repo } = await requireSession();
  const { id } = await params;
  const c = await repo.getCharacter(id).catch(() => null);
  if (!c) notFound();
  const primary = c.images.find((i) => i.isPrimary) ?? c.images[0];
  const p = c.personality;

  return (
    <div className="space-y-8">
      <Link href="/characters" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Characters
      </Link>

      <div className="grid gap-8 lg:grid-cols-[340px_1fr]">
        <div className="space-y-4">
          <Panel ornate className="overflow-hidden">
            <div className="relative aspect-[3/4] bg-gradient-to-b from-violet/30 to-accent/20">
              {primary ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/character-images/${primary.storagePath}`} alt={c.name} className="h-full w-full object-cover" />
              ) : (
                <span className="absolute inset-0 grid place-items-center font-display text-7xl text-white/60">{c.name.slice(0, 1)}</span>
              )}
            </div>
          </Panel>
          {c.images.length > 1 && (
            <div className="grid grid-cols-4 gap-2">
              {c.images.map((img) => (
                <div key={img.id} className="aspect-square overflow-hidden rounded-xl border border-line bg-black/30" title={img.label}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/files/character-images/${img.storagePath}`} alt={img.label} className="h-full w-full object-cover" />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-4xl font-bold">{c.name}</h1>
              <p className="mt-1 text-ink-muted">{[c.age && `${c.age}`, c.gender, c.species, c.occupation].filter(Boolean).join(" · ")}</p>
              {c.tagline && <p className="mt-3 max-w-xl text-lg text-ink">{c.tagline}</p>}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {c.folder && <Badge tone="gold">{c.folder}</Badge>}
                {c.tags.map((t) => (
                  <Badge key={t}>{t}</Badge>
                ))}
              </div>
            </div>
            <CharacterActions characterId={c.id} name={c.name} />
          </div>

          <ProfileSection title="Appearance" text={c.appearance} extra={c.identifyingDetails} />

          {(p.traits.length > 0 || p.temperament) && (
            <Panel className="p-6">
              <h2 className="mb-3 font-display text-xl font-semibold">Personality</h2>
              {p.traits.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {p.traits.map((t) => (
                    <Badge key={t} tone="violet">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
              {p.temperament && <p className="mb-4 text-sm text-ink-muted">{p.temperament}</p>}
              <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
                <ListRow label="Strengths" items={p.strengths} />
                <ListRow label="Weaknesses" items={p.weaknesses} />
                <ListRow label="Likes" items={p.likes} />
                <ListRow label="Dislikes" items={p.dislikes} />
                <ListRow label="Motivations" items={p.motivations} />
                <ListRow label="Goals" items={p.goals} />
                <ListRow label="Fears" items={p.fears} />
                <ListRow label="Habits & mannerisms" items={[...p.habits, ...p.mannerisms]} />
              </dl>
              {p.secrets.length > 0 && (
                <p className="mt-4 flex items-center gap-2 text-xs text-ink-faint">
                  <Lock className="h-3.5 w-3.5" /> {p.secrets.length} secret{p.secrets.length > 1 ? "s" : ""} hidden from the player
                </p>
              )}
            </Panel>
          )}

          <ProfileSection title="Background" text={c.background.biography} extra={c.background.currentCircumstances} />
          <VoiceSection c={c} />

          <Panel className="p-6">
            <h2 className="mb-2 font-display text-xl font-semibold">Default relationship</h2>
            <p className="text-sm text-ink">{RELATIONSHIP_TYPES.find((r) => r.value === c.defaultRelationship.type)?.label}</p>
            {c.defaultRelationship.notes && <p className="mt-1 text-sm text-ink-muted">{c.defaultRelationship.notes}</p>}
          </Panel>

          {c.images.length > 0 && (
            <Panel className="p-6">
              <h2 className="mb-3 font-display text-xl font-semibold">Reference images</h2>
              <ul className="space-y-2 text-sm">
                {c.images.map((img) => (
                  <li key={img.id}>
                    <span className="text-ink">{img.label || "Untitled"}</span>{" "}
                    <span className="text-ink-faint">· {IMAGE_CATEGORIES.find((x) => x.value === img.category)?.label}</span>
                    {img.description && <p className="text-ink-muted">{img.description}</p>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function ProfileSection({ title, text, extra }: { title: string; text: string; extra?: string }) {
  if (!text && !extra) return null;
  return (
    <Panel className="p-6">
      <h2 className="mb-2 font-display text-xl font-semibold">{title}</h2>
      {text && <p className="whitespace-pre-line text-sm leading-relaxed text-ink-muted">{text}</p>}
      {extra && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-muted">{extra}</p>}
    </Panel>
  );
}

function VoiceSection({ c }: { c: Character }) {
  const b = c.behavior;
  if (!b.speechStyle && b.sampleLines.length === 0) return null;
  return (
    <Panel className="p-6">
      <h2 className="mb-2 font-display text-xl font-semibold">Voice</h2>
      {b.speechStyle && <p className="text-sm text-ink-muted">{b.speechStyle}</p>}
      {b.sampleLines.map((l) => (
        <p key={l} className="mt-3 rounded-xl bg-black/25 px-4 py-2 text-sm italic text-ink">
          &ldquo;{l}&rdquo;
        </p>
      ))}
    </Panel>
  );
}

function ListRow({ label, items }: { label: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <dt className="text-xs uppercase tracking-[0.14em] text-ink-faint">{label}</dt>
      <dd className="text-ink">{items.join(", ")}</dd>
    </div>
  );
}
