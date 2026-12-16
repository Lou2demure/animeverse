import type { Metadata } from "next";
import { LibraryBig, Plus } from "lucide-react";
import { ScenarioCard } from "@/components/library/cards";
import { PageHeader } from "@/components/layout/page-header";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, SectionHeader } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Scenarios" };

export default async function ScenariosPage() {
  const { repo } = await requireSession();
  const scenarios = await repo.listScenarios({ limit: 500 });
  const ready = scenarios.filter((s) => s.status === "ready");
  const drafts = scenarios.filter((s) => s.status === "draft");
  return (
    <>
      <PageHeader
        kicker="Scenario library"
        title="Scenarios"
        description="Premises, settings, genres and casts. Drafts are saved here until you are ready to play."
        actions={
          <ButtonLink href="/scenarios/new" icon={<Plus className="h-4 w-4" />}>
            New scenario
          </ButtonLink>
        }
      />
      {scenarios.length === 0 ? (
        <EmptyState
          icon={<LibraryBig className="h-8 w-8" />}
          title="No scenarios yet"
          body="Write a premise, pick genres, choose your cast and set the opening scene."
          action={<ButtonLink href="/scenarios/new">Build a scenario</ButtonLink>}
        />
      ) : (
        <div className="space-y-10">
          {ready.length > 0 && (
            <section>
              <SectionHeader kicker="Ready" title="Ready to play" />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {ready.map((s) => (
                  <ScenarioCard key={s.id} scenario={s} />
                ))}
              </div>
            </section>
          )}
          {drafts.length > 0 && (
            <section>
              <SectionHeader kicker="In progress" title="Drafts" />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {drafts.map((s) => (
                  <ScenarioCard key={s.id} scenario={s} href={`/scenarios/${s.id}/edit`} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
