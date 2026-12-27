import type { Metadata } from "next";
import { CharacterEditor } from "@/components/characters/character-editor";
import { PageHeader } from "@/components/layout/page-header";
import { requireSession } from "@/lib/auth/session";
import { characterFormSchema } from "@/lib/data/schemas";

export const metadata: Metadata = { title: "New character" };

export default async function NewCharacterPage() {
  await requireSession();
  const initial = characterFormSchema.parse({ name: "New character" });
  return (
    <>
      <PageHeader kicker="Character creator" title="Create a character" description="Give them a name, then add their artwork and expressions." />
      <CharacterEditor characterId={null} initial={{ ...initial, name: "" }} />
    </>
  );
}
