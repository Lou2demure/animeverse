import "server-only";
import { getAIForPlayer } from "@/lib/ai";
import { batchingEnabled, collectBatchJobs, submitBatchJob } from "@/lib/ai/batch";
import "./batch-consolidate";
import { NotFoundError, type DataRepository } from "@/lib/data/repository";
import type { Character } from "@/lib/data/schemas";
import type { AppUser } from "@/lib/data/types";
import { UserFacingError } from "@/lib/utils/errors";
import { buildVisualCatalog, type VisualCatalog } from "@/lib/visuals/catalog";
import { validateTurn } from "./delta";
import { CONSOLIDATE_SYSTEM, consolidationPrompt, consolidationSchema, fallbackSummary, pickConsolidation, toConsolidation, validConsolidation } from "./consolidate";
import { mentionedIn } from "./memory";
import { retrieveMemories } from "./retrieval";
import { NARRATE_SYSTEM, buildTurnContextParts, turnOutputSchema } from "./narrate";
import { initialRelationship, StoryConflictError, type StorySnapshot, type StoryState, type TurnDelta } from "./types";

/**
 * The story engine. One turn:
 *   load state from the database → rank memories → build context
 *   → narrate_turn (structured) → validate and clamp → save atomically.
 * The model never writes to the database directly.
 */
type Ctx = { user: AppUser; repo: DataRepository };

export type TurnInput =
  | { type: "opening" }
  | { type: "choice"; index: number; expectedTurn: number }
  | { type: "free"; text: string; expectedTurn: number }
  | { type: "continue"; expectedTurn: number };

export const MAX_FREE_TEXT = 500;
const SUMMARY_EVERY = 6;

function sheetOf(c: Character): string {
  const p = c.personality;
  const parts = [
    c.tagline,
    [c.age && `age ${c.age}`, c.gender, c.species, c.occupation].filter(Boolean).join(", "),
    c.appearance && `Looks: ${c.appearance.slice(0, 400)}`,
    p.traits.length && `Traits: ${p.traits.join(", ")}`,
    p.temperament && `Temperament: ${p.temperament}`,
    p.likes.length && `Likes: ${p.likes.join(", ")}`,
    p.dislikes.length && `Dislikes: ${p.dislikes.join(", ")}`,
    p.fears.length && `Fears: ${p.fears.join(", ")}`,
    p.motivations.length && `Motivations: ${p.motivations.join(", ")}`,
    p.goals.length && `Goals: ${p.goals.join(", ")}`,
    p.emotionalTendencies && `Emotionally: ${p.emotionalTendencies}`,
    c.behavior.speechStyle && `Speech: ${c.behavior.speechStyle}`,
    c.behavior.vocabulary && `Vocabulary: ${c.behavior.vocabulary}`,
    c.behavior.sampleLines.length && `Sample lines: ${c.behavior.sampleLines.map((l) => `"${l}"`).join(" ")}`,
    c.behavior.towardProtagonist && `Toward the protagonist: ${c.behavior.towardProtagonist}`,
    c.behavior.reactions && `Reactions: ${c.behavior.reactions}`,
    c.background.biography && `Background: ${c.background.biography.slice(0, 600)}`,
    c.background.currentCircumstances && `Now: ${c.background.currentCircumstances.slice(0, 300)}`,
    c.background.personalConflicts && `Inner conflict: ${c.background.personalConflicts.slice(0, 300)}`,
  ];
  return parts.filter(Boolean).join(". ").slice(0, 3000);
}

export async function startStory(ctx: Ctx, scenarioId: string): Promise<string> {
  const scenario = await ctx.repo.getScenario(scenarioId);
  if (!scenario) throw new NotFoundError("Scenario");
  if (scenario.status !== "ready" || !scenario.protagonist) {
    throw new UserFacingError("Finish the scenario and mark it ready before starting a story.");
  }
  const characters = (await Promise.all(scenario.cast.map((m) => ctx.repo.getCharacter(m.characterId)))).filter((c): c is Character => !!c);
  if (!characters.length) throw new UserFacingError("This scenario's cast is empty. Add a character first.");
  const byId = new Map(characters.map((c) => [c.id, c]));
  const cast = scenario.cast.filter((m) => byId.has(m.characterId));

  const snapshot: StorySnapshot = {
    scenarioId: scenario.id,
    title: scenario.title,
    premise: scenario.premise,
    setting: scenario.setting,
    worldBuilding: scenario.worldBuilding,
    openingSituation: scenario.openingSituation,
    initialConflict: scenario.initialConflict,
    tone: scenario.tone,
    pacing: scenario.pacing,
    genres: [...scenario.genres, ...scenario.customGenres],
    worldFacts: scenario.worldFacts,
    locations: scenario.locations,
    illustrationLinks: scenario.illustrationLinks,
    protagonist: scenario.protagonist,
    cast: cast.map((m) => {
      const c = byId.get(m.characterId)!;
      return {
        characterId: c.id,
        name: c.name,
        role: m.role,
        relationshipToProtagonist: m.relationshipToProtagonist,
        relationshipNotes: m.relationshipNotes,
        presentAtStart: m.presentAtStart,
        sheet: sheetOf(c) + (m.relationshipNotes ? `. With the protagonist: ${m.relationshipNotes}` : ""),
        secrets: c.personality.secrets,
      };
    }),
    npcRelationships: scenario.npcRelationships,
  };

  const defaultLocation = scenario.locations.find((l) => l.isDefault) ?? scenario.locations[0] ?? null;
  const id = await ctx.repo.createStory({
    title: scenario.title,
    snapshot,
    locationId: defaultLocation?.id ?? null,
    relationships: cast.map((m) => initialRelationship(m.characterId, m.relationshipToProtagonist)),
    characters: cast.map((m) => ({ characterId: m.characterId, isPresent: m.presentAtStart, mood: "", outfit: null })),
  });

  // The opening scene. If the AI call fails the story still exists and the
  // play screen offers to try the opening again.
  try {
    await playTurn(ctx, id, { type: "opening" });
  } catch (err) {
    console.error("[story] opening turn failed", err);
  }
  return id;
}

/**
 * The visual catalog for a story: its snapshot plus the user's current art. With `withDisplay`, also the live sprite
 * placement / dialogue theme settings (the game screen needs them; the
 * storyteller doesn't).
 */
export async function loadStoryCatalog(repo: DataRepository, state: StoryState, opts: { withDisplay?: boolean } = {}): Promise<VisualCatalog> {
  const castIds = state.snapshot.cast.map((c) => c.characterId);
  const [images, backgrounds, illustrations, display] = await Promise.all([
    repo.listAllCharacterImages(castIds),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
    opts.withDisplay ? repo.getStageDisplay(state.session.scenarioId, castIds).catch(() => undefined) : undefined,
  ]);
  const s = state.snapshot;
  return buildVisualCatalog({
    scenario: {
      locations: s.locations,
      illustrationLinks: s.illustrationLinks,
      cast: s.cast.map((c) => ({ ...c, relationshipNotes: c.relationshipNotes ?? "" })),
    },
    characters: s.cast.map((c) => ({ id: c.characterId, name: c.name, images: images[c.characterId] ?? [] })),
    backgrounds,
    illustrations,
    display,
  });
}

export type TurnResult = { turn: number; usedMemoryIds: string[]; warnings: string[]; isMock: boolean };

export async function playTurn(ctx: Ctx, storyId: string, input: TurnInput): Promise<TurnResult> {
  const state = await ctx.repo.getStory(storyId);
  if (!state) throw new NotFoundError("Story");
  if (state.session.status !== "active") throw new UserFacingError("This story has ended.");
  if (input.type !== "opening" && input.expectedTurn !== state.session.turn) throw new StoryConflictError();
  if (input.type === "opening" && state.session.turn !== 0) throw new StoryConflictError();

  let playerInput: TurnDelta["playerInput"] = null;
  let action: string;
  if (input.type === "opening" || state.session.turn === 0) {
    action = `Begin the story. Opening situation: ${state.snapshot.openingSituation || state.snapshot.premise || "the protagonist arrives."}`;
  } else if (input.type === "choice") {
    const text = state.session.pendingChoices[input.index];
    if (!text) throw new UserFacingError("That choice is no longer available.");
    playerInput = { text, wasFreeText: false, offeredChoices: state.session.pendingChoices };
    action = `The protagonist chose: "${text}"`;
  } else if (input.type === "free") {
    const text = input.text.replace(/\s+/g, " ").trim().slice(0, MAX_FREE_TEXT);
    if (!text) throw new UserFacingError("Write what you say or do first.");
    playerInput = { text, wasFreeText: true, offeredChoices: state.session.pendingChoices };
    action = `The protagonist (free input, interpret it as what they say or do; do not add more): "${text}"`;
  } else {
    action = "The protagonist waits and lets the scene continue. Move the story forward.";
  }

  // Finished background jobs (Batch API) from earlier turns: apply them first.
  await collectBatchJobs(ctx.user.id).catch((err) => console.warn("[story] collecting batch jobs failed:", err instanceof Error ? err.message : err));

  const catalog = await loadStoryCatalog(ctx.repo, state);
  // Present characters, plus anyone the player mentions by name: talking
  // about someone brings back what they (and others) remember of them.
  const mentioned = mentionedIn(playerInput?.text ?? "", state.snapshot.cast);
  const presentIds = [...new Set([...state.characters.filter((c) => c.isPresent).map((c) => c.characterId), ...mentioned])];
  const memories = await retrieveMemories(state.memories, { turn: state.session.turn + 1, presentIds, input: playerInput?.text ?? "" });

  const context = buildTurnContextParts({ state, catalog, memories, action, wantSummary: (state.session.turn + 1) % SUMMARY_EVERY === 0 });
  const result = await (await getAIForPlayer(ctx.repo)).run(
    {
      task: "narrate_turn",
      system: NARRATE_SYSTEM,
      messages: [
        {
          role: "user",
          // The story's world and cast are a cached prefix: later turns read
          // them from the prompt cache instead of paying for them again.
          content: [
            { type: "text", text: context.stable, cache: true },
            { type: "text", text: context.volatile },
          ],
        },
      ],
      schema: turnOutputSchema,
      // Too large for constrained decoding ("compiled grammar is too large").
      outputMode: "tool",
    },
    { userId: ctx.user.id, sessionId: storyId },
  );

  const { delta, warnings } = validateTurn(result.data, { state, catalog, playerInput });
  const consolidation = await consolidateOldMemories(ctx, storyId, state, delta.turn);
  delta.consolidation = consolidation?.merged ?? null;
  await ctx.repo.applyTurn(storyId, state.session.turn, delta);
  if (consolidation?.batch && delta.consolidation) {
    // Half-price summary later; the plain digest saved now stands until then.
    await submitBatchJob({
      userId: ctx.user.id,
      sessionId: storyId,
      task: "consolidate_memories",
      system: CONSOLIDATE_SYSTEM,
      prompt: consolidation.batch.prompt,
      payload: { sessionId: storyId, firstMemoryId: delta.consolidation.memoryIds[0], digest: delta.consolidation.content },
    }).catch((err) => console.warn(`[story ${storyId}] batch submit failed; keeping the digest:`, err instanceof Error ? err.message : err));
  }
  if (warnings.length) console.warn(`[story ${storyId}] turn ${delta.turn}:`, warnings.join(" | "));
  return { turn: delta.turn, usedMemoryIds: memories.map((m) => m.id), warnings, isMock: result.isMock };
}

/**
 * Merges a character's old minor memories into one summary, saved with this
 * turn. Best effort: if the AI call fails, a plain digest is used instead;
 * the turn itself never fails because of this.
 */
async function consolidateOldMemories(ctx: Ctx, storyId: string, state: StoryState, turn: number) {
  const pick = pickConsolidation(state.memories, turn);
  if (!pick) return null;
  const name = state.snapshot.cast.find((c) => c.characterId === pick.characterId)?.name ?? "Someone";
  let summary = fallbackSummary(name, pick.memories);
  let keywords: string[] = [];
  const ai = await getAIForPlayer(ctx.repo);
  if (await batchingEnabled(ai)) {
    return {
      merged: validConsolidation(toConsolidation(pick, summary, keywords), state),
      batch: { prompt: consolidationPrompt(name, pick.memories) },
    };
  }
  try {
    const r = await ai.run(
      {
        task: "consolidate_memories",
        system: CONSOLIDATE_SYSTEM,
        messages: [{ role: "user", content: consolidationPrompt(name, pick.memories) }],
        schema: consolidationSchema,
      },
      { userId: ctx.user.id, sessionId: storyId },
    );
    if (r.data.summary.trim()) ({ summary, keywords } = r.data);
  } catch (err) {
    console.warn(`[story ${storyId}] memory consolidation fell back to a digest:`, err instanceof Error ? err.message : err);
  }
  return { merged: validConsolidation(toConsolidation(pick, summary, keywords), state), batch: null };
}
