import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CharacterEditor } from "@/components/characters/character-editor";
import { PageHeader } from "@/components/layout/page-header";
import { requireSession } from "@/lib/auth/session";
import { assetUrl } from "@/lib/visuals/urls";

/** "Describe with AI" runs as a server action on this page; give it room on Vercel. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Edit character" };

const TABS = ["basics", "references", "display"] as const;

export default async function EditCharacterPage({ params, searchParams }: PageProps<"/characters/[id]/edit">) {
  const { repo } = await requireSession();
  const { id } = await params;
  const sp = await searchParams;
  const [character, all, backgrounds] = await Promise.all([
    repo.getCharacter(id).catch(() => null),
    repo.listCharacters({ limit: 200 }),
    repo.listLibraryAssets("background").catch(() => []),
  ]);
  if (!character) notFound();
  const otherCharacters = all.filter((c) => c.id !== id).map((c) => ({ id: c.id, name: c.name }));
  // Only what the form edits. The older details (personality and so on) stay in the database.
  const { images, id: _id, createdAt: _c, updatedAt: _u, personality: _p, background: _b, behavior: _h, defaultRelationship: _r, ...initial } = character;
  void [_id, _c, _u, _p, _b, _h, _r];
  const tab = TABS.find((t) => t === sp.tab) ?? "basics";
  return (
    <>
      <PageHeader kicker="Character creator" title={character.name} description="Changes are saved when you press Save." />
      <CharacterEditor characterId={character.id} initial={initial} images={images} otherCharacters={otherCharacters}
        backgrounds={backgrounds.map((b) => ({ id: b.id, name: b.name, src: assetUrl("scene-assets", b.storagePath)! }))}
        initialTab={tab}
      />
    </>
  );
}
