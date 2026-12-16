import type { Metadata } from "next";
import { Compass } from "lucide-react";
import { ScenarioCard } from "@/components/library/cards";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Explore" };

export default async function ExplorePage() {
  const { user, repo } = await requireSession();
  const scenarios = await repo.listPublicScenarios({ limit: 24 });
  return (
    <>
      <PageHeader
        kicker="Discover"
        title="Explore"
        description="Scenarios other players have chosen to publish. Your own content is private unless you publish it."
      />
      {scenarios.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {scenarios.map((s) => (
            <ScenarioCard key={s.id} scenario={s} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Compass className="h-8 w-8" />}
          title="Nothing published yet"
          body={
            user.isDemo
              ? "Community content needs an account-backed deployment. Demo players are isolated from each other."
              : "When players publish scenarios, they will show up here."
          }
        />
      )}
    </>
  );
}
