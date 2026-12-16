import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CharacterEditor } from "@/components/characters/character-editor";
import { PageHeader } from "@/components/layout/page-header";
import { requireSession } from "@/lib/auth/session";
import type { CharacterInput } from "@/lib/data/schemas";

/** Story and image-description AI calls run as server actions on this page; give them room on Vercel. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Edit character" };

const TABS = ["basics", "personality", "background", "behavior", "relationship", "references"] as const;

export default async function EditCharacterPage({ params, searchParams }: PageProps<"/characters/[id]/edit">) {
  const { repo } = await requireSession();
  const { id } = await params;
  const sp = await searchParams;
  const [character, all] = await Promise.all([repo.getCharacter(id).catch(() => null), repo.listCharacters({ limit: 200 })]);
  if (!character) notFound();
  const otherCharacters = all.filter((c) => c.id !== id).map((c) => ({ id: c.id, name: c.name }));
  const { images, id: _id, createdAt: _c, updatedAt: _u, ...input } = character;
  void _id; void _c; void _u;
  const tab = TABS.find((t) => t === sp.tab) ?? "basics";
  return (
    <>
      <PageHeader kicker="Character creator" title={character.name} description="Changes are saved when you press Save." />
      <CharacterEditor characterId={character.id} initial={input as CharacterInput} images={images} otherCharacters={otherCharacters} initialTab={tab} />
    </>
  );
}
