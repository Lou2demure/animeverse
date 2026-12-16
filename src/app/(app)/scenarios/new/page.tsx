import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ScenarioEditor } from "@/components/scenarios/scenario-editor";
import { requireSession } from "@/lib/auth/session";
import { scenarioInputSchema } from "@/lib/data/schemas";
import { getCastOptions, getVisualLibrary } from "@/lib/services/scenarios";

export const metadata: Metadata = { title: "New scenario" };

export default async function NewScenarioPage() {
  const { repo } = await requireSession();
  const [profile, castOptions, library] = await Promise.all([repo.getProfile(), getCastOptions(repo), getVisualLibrary(repo)]);
  const initial = { ...scenarioInputSchema.parse({ title: "x" }), title: "" };
  return (
    <>
      <PageHeader kicker="Scenario builder" title="Build a scenario" description="Drafts save automatically once you've given it a title." />
      <ScenarioEditor scenarioId={null} initial={initial} castOptions={castOptions} library={library} displayName={profile.displayName} />
    </>
  );
}
