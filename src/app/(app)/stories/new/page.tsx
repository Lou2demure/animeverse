import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { NewStoryForm } from "@/components/scripts/new-story-form";
import { requireSession } from "@/lib/auth/session";
import { assetUrl, thumbUrl } from "@/lib/visuals/urls";

export const metadata: Metadata = { title: "New story" };

export default async function NewStoryPage({ searchParams }: PageProps<"/stories/new">) {
  const { repo } = await requireSession();
  const { pack: packId } = await searchParams;
  const [characters, images, packs] = await Promise.all([repo.listCharacters({ limit: 1000 }), repo.listAllCharacterImages(), typeof packId === "string" ? repo.listAssetPacks() : []]);
  const inPack = new Set(packs.find((p) => p.id === packId)?.items.flatMap((i) => (i.kind === "character" ? [i.id] : [])));
  return (
    <>
      <PageHeader kicker="Your visual novels" title="New story" />
      <NewStoryForm
        initialCast={characters.filter((c) => inPack.has(c.id)).map((c) => c.id)}
        characters={characters.map((c) => {
          // The small version of their default artwork, when there is one
          const art = images[c.id]?.find((i) => i.storagePath === c.primaryImagePath);
          return { id: c.id, name: c.name, src: art ? thumbUrl("character-images", art) : assetUrl("character-images", c.primaryImagePath) };
        })}
      />
    </>
  );
}
