import type { Metadata } from "next";
import { UserRoundPlus } from "lucide-react";
import { CharacterCard, PhaseNotice } from "@/components/library/cards";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Characters" };

export default async function CharactersPage() {
  const { repo } = await requireSession();
  const characters = await repo.listCharacters();
  return (
    <>
      <PageHeader
        kicker="Character library"
        title="Characters"
        description="Your cast, reusable across every scenario. Each one keeps their own personality, history and reference art."
      />
      <div className="mb-6">
        <PhaseNotice phase={2}>
          The character creator (personality, background, behaviour and multiple reference images) arrives in Phase 2.
        </PhaseNotice>
      </div>
      {characters.length ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {characters.map((c) => (
            <CharacterCard key={c.id} character={c} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<UserRoundPlus className="h-8 w-8" />} title="Your library is empty" body="Characters you create will appear here." />
      )}
    </>
  );
}
