import type { Metadata } from "next";
import { CharacterEditor } from "@/components/characters/character-editor";
import { PageHeader } from "@/components/layout/page-header";
import { requireSession } from "@/lib/auth/session";
import { characterInputSchema } from "@/lib/data/schemas";

export const metadata: Metadata = { title: "New character" };

export default async function NewCharacterPage() {
  await requireSession();
  const initial = characterInputSchema.parse({ name: "New character" });
  return (
    <>
      <PageHeader kicker="Character creator" title="Create a character" description="Start with the basics. You can come back and add depth any time." />
      <CharacterEditor characterId={null} initial={{ ...initial, name: "" }} />
    </>
  );
}
