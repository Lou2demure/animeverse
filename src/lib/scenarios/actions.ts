"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { scenarioInputSchema } from "@/lib/data/schemas";
import { fieldErrors, toActionError, type ActionResult } from "@/lib/utils/action-result";

const id = z.uuid();

function revalidateScenario(scenarioId?: string) {
  revalidatePath("/scenarios");
  revalidatePath("/home");
  if (scenarioId) revalidatePath(`/scenarios/${scenarioId}`);
}

export async function saveScenarioAction(
  scenarioId: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string; updatedAt: string }>> {
  const session = await requireSession();
  if (scenarioId !== null && !id.safeParse(scenarioId).success) return { ok: false, error: "Invalid scenario." };
  const parsed = scenarioInputSchema.safeParse(input);
  if (!parsed.success) {
    const errs = fieldErrors(parsed.error, input);
    return { ok: false, error: Object.values(errs)[0] ?? "Please fix the highlighted fields.", fieldErrors: errs };
  }
  try {
    const savedId = await session.repo.saveScenario(scenarioId, parsed.data);
    revalidateScenario(savedId);
    return { ok: true, data: { id: savedId, updatedAt: new Date().toISOString() } };
  } catch (err) {
    return toActionError(err, "saveScenario");
  }
}

export async function duplicateScenarioAction(scenarioId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scenarioId).success) return { ok: false, error: "Invalid scenario." };
  let newId: string;
  try {
    newId = await session.repo.duplicateScenario(scenarioId);
  } catch (err) {
    return toActionError(err, "duplicateScenario");
  }
  revalidateScenario();
  redirect(`/scenarios/${newId}/edit`);
}

export async function deleteScenarioAction(scenarioId: string): Promise<ActionResult> {
  const session = await requireSession();
  if (!id.safeParse(scenarioId).success) return { ok: false, error: "Invalid scenario." };
  try {
    await session.repo.deleteScenario(scenarioId);
  } catch (err) {
    return toActionError(err, "deleteScenario");
  }
  revalidateScenario();
  redirect("/scenarios");
}
