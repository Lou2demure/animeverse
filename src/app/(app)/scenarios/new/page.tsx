import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { ScenarioEditor } from "@/components/scenarios/scenario-editor";
import { requireSession } from "@/lib/auth/session";
import { scenarioInputSchema, type ScenarioInput } from "@/lib/data/schemas";
import { getCastOptions, getVisualLibrary } from "@/lib/services/scenarios";

export const metadata: Metadata = { title: "New scenario" };

/**
 * Once the first autosave creates the draft, the editor puts `?draft=<id>` on
 * this URL (without navigating), so a reload reopens that draft instead of
 * starting a new one. Rendering the draft here, rather than on /edit, keeps
 * the editor mounted when a save refreshes the page, so nothing typed or the
 * step the user is on gets reset while a slow database round-trip finishes.
 */
export default async function NewScenarioPage({ searchParams }: PageProps<"/scenarios/new">) {
  const sp = await searchParams;
  const draftId = typeof sp.draft === "string" && /^[0-9a-f-]{36}$/i.test(sp.draft) ? sp.draft : null;
  const { repo } = await requireSession();
  const [draft, profile, castOptions, library] = await Promise.all([
    draftId ? repo.getScenario(draftId).catch(() => null) : null,
    repo.getProfile(),
    getCastOptions(repo),
    getVisualLibrary(repo),
  ]);
  let initial: ScenarioInput = { ...scenarioInputSchema.parse({ title: "x" }), title: "" };
  if (draft) {
    const { id: _id, protagonistId: _p, createdAt: _c, updatedAt: _u, ...input } = draft;
    void _id; void _p; void _c; void _u;
    initial = input as ScenarioInput;
  }
  return (
    <>
      <PageHeader kicker="Scenario builder" title="Build a scenario" description="Drafts save automatically once you've given it a title." />
      <ScenarioEditor scenarioId={draft?.id ?? null} initial={initial} castOptions={castOptions} library={library} displayName={profile.displayName}
        initialStep={draft && typeof sp.step === "string" ? sp.step : undefined}
      />
    </>
  );
}
