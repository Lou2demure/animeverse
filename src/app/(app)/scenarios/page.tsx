import type { Metadata } from "next";
import { LibraryBig } from "lucide-react";
import { PhaseNotice, ScenarioCard } from "@/components/library/cards";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Scenarios" };

export default async function ScenariosPage() {
  const { repo } = await requireSession();
  const scenarios = await repo.listScenarios();
  return (
    <>
      <PageHeader
        kicker="Scenario library"
        title="Scenarios"
        description="Premises, settings, genres and casts. Drafts are saved here until you are ready to play."
      />
      <div className="mb-6">
        <PhaseNotice phase={2}>
          The scenario builder (guided and advanced modes, genre mixing, cast and protagonist setup) arrives in Phase 2.
        </PhaseNotice>
      </div>
      {scenarios.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {scenarios.map((s) => (
            <ScenarioCard key={s.id} scenario={s} />
          ))}
        </div>
      ) : (
        <EmptyState icon={<LibraryBig className="h-8 w-8" />} title="No scenarios yet" body="Scenarios you create or save as drafts will appear here." />
      )}
    </>
  );
}
