import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ScenarioEditor } from "@/components/scenarios/scenario-editor";
import { requireSession } from "@/lib/auth/session";
import type { ScenarioInput } from "@/lib/data/schemas";
import { getCastOptions, getVisualLibrary } from "@/lib/services/scenarios";

export const metadata: Metadata = { title: "Edit scenario" };

export default async function EditScenarioPage({ params, searchParams }: PageProps<"/scenarios/[id]/edit">) {
  const sp = await searchParams;
  const { repo } = await requireSession();
  const { id } = await params;
  const [scenario, profile, castOptions, library] = await Promise.all([
    repo.getScenario(id).catch(() => null),
    repo.getProfile(),
    getCastOptions(repo),
    getVisualLibrary(repo),
  ]);
  if (!scenario) notFound();
  const { id: _id, protagonistId: _p, createdAt: _c, updatedAt: _u, ...input } = scenario;
  void _id; void _p; void _c; void _u;
  return (
    <>
      <PageHeader kicker="Scenario builder" title={scenario.title} description="Drafts save automatically. Ready scenarios save when you press Save." />
      <ScenarioEditor scenarioId={scenario.id} initial={input as ScenarioInput} castOptions={castOptions} library={library} displayName={profile.displayName}
        initialStep={typeof sp.step === "string" ? sp.step : undefined}
        justSaved={sp.saved === "1"}
      />
    </>
  );
}
