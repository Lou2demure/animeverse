import type { Metadata } from "next";
import { Plus, UserRoundPlus } from "lucide-react";
import { CharacterLibrary } from "@/components/characters/character-library";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Characters" };

export default async function CharactersPage() {
  const { repo } = await requireSession();
  const characters = await repo.listCharacters({ limit: 500 });
  return (
    <>
      <PageHeader
        kicker="Character library"
        title="Characters"
        description="Your cast, reusable across every scenario. Each one keeps their own personality, history and reference art."
        actions={
          <ButtonLink href="/characters/new" icon={<Plus className="h-4 w-4" />}>
            New character
          </ButtonLink>
        }
      />
      {characters.length ? (
        <CharacterLibrary characters={characters} />
      ) : (
        <EmptyState
          icon={<UserRoundPlus className="h-8 w-8" />}
          title="Your library is empty"
          body="Create your first character: give them a look, a personality and a few secrets."
          action={<ButtonLink href="/characters/new">Create a character</ButtonLink>}
        />
      )}
    </>
  );
}
