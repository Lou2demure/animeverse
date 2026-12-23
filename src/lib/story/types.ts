import type { CastMember, ProtagonistInput, ScenarioLocation, IllustrationLink, WorldFact, Pacing } from "@/lib/data/schemas";
import type { VisualInstruction } from "@/lib/visuals/resolve";

/**
 * Stories played with the old AI storyteller. No new ones are made: these
 * types describe what is already in the database (or the demo store) so those
 * stories can still be listed, replayed, copied to the script editor and
 * deleted. Stories written by hand are in lib/scripts.
 */

export const RELATIONSHIP_DIMENSIONS = ["friendship", "affection", "trust", "romance", "respect", "rivalry", "hostility", "jealousy"] as const;
export type RelationshipDimension = (typeof RELATIONSHIP_DIMENSIONS)[number];
/** rivalry, hostility and jealousy are 0..100; the rest are -100..100. */
export const UNSIGNED_DIMENSIONS: ReadonlySet<RelationshipDimension> = new Set(["rivalry", "hostility", "jealousy"]);
export type RelationshipValues = Record<RelationshipDimension, number>;

export const MEMORY_TYPES = ["experience", "conversation", "promise", "argument", "revelation", "secret", "opinion", "relationship"] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];
export const EPISTEMIC = ["witnessed", "told", "believes", "suspects", "misinformed"] as const;
export type Epistemic = (typeof EPISTEMIC)[number];
export const IMPORTANCE = ["minor", "moderate", "major", "critical"] as const;
export type Importance = (typeof IMPORTANCE)[number];

/** Frozen copy of the scenario taken when the story starts. */
export type StorySnapshot = {
  scenarioId: string;
  title: string;
  premise: string;
  setting: string;
  worldBuilding: string;
  openingSituation: string;
  initialConflict: string;
  tone: string;
  pacing: Pacing;
  genres: string[];
  worldFacts: WorldFact[];
  locations: ScenarioLocation[];
  illustrationLinks: IllustrationLink[];
  protagonist: ProtagonistInput;
  cast: (Pick<CastMember, "characterId" | "role" | "relationshipToProtagonist" | "relationshipNotes" | "presentAtStart"> & {
    name: string;
    /** Compact character sheet used in prompts. */
    sheet: string;
    /** Facts only this character knows; never shown to the player. */
    secrets: string[];
  })[];
  npcRelationships: { fromCharacterId: string; toCharacterId: string; label: string; description: string }[];
};

export type StoryMessage = {
  seq: number;
  turn: number;
  kind: "narration" | "dialogue" | "player" | "system" | "thought";
  speakerId: string | null;
  speakerName: string | null;
  content: string;
  expression: string | null;
  /** A voice clip the creator chose for this line (dialogue_messages.meta.voiceClipId). */
  voiceClipId?: string | null;
};

export type StoryMemory = {
  id: string;
  /** null = story-level memory (milestones, decisions, plot threads). */
  characterId: string | null;
  type: MemoryType | "milestone" | "decision" | "plot_thread";
  content: string;
  importance: number;
  epistemic: Epistemic;
  aboutProtagonist: boolean;
  keywords: string[];
  turn: number;
  /** Demo store only: set when this memory was merged into a summary at that turn (inactive from then on). */
  supersededAtTurn?: number;
};

export const KNOWLEDGE_HOW = ["witnessed", "told", "rumor", "deduced"] as const;
export type KnowledgeHow = (typeof KNOWLEDGE_HOW)[number];
/** Who knows about an event, how they learned it, and the version they believe (null = the truth). */
export type EventKnowledge = { characterId: string; how: KnowledgeHow; believedVersion: string | null; turn?: number };
export type StoryEvent = {
  id: string;
  title: string;
  description: string;
  importance: Importance;
  turn: number;
  witnessIds: string[];
  knowledge: EventKnowledge[];
};
export type Consequence = { id: string; description: string; triggerCondition: string; earliestTurn: number; status: "pending" | "fired" | "expired" };
export type RelationshipState = RelationshipValues & { characterId: string; label: string };
/** How one cast member feels about another (directed). Only pairs that have changed are stored. */
export type NpcRelationshipState = RelationshipValues & { fromId: string; toId: string; label: string };
export type StoryChapter = { index: number; title: string; summary: string; status: "active" | "completed"; startedTurn: number };
export type CharacterPlayState = {
  characterId: string;
  isPresent: boolean;
  mood: string;
  outfit: string | null;
  /** What they want right now (hidden from the player). */
  goal?: string;
  /** Where they are and what they're doing while off stage (hidden from the player). */
  whereabouts?: string;
};

export type StorySessionInfo = {
  id: string;
  scenarioId: string | null;
  title: string;
  status: "active" | "completed" | "abandoned";
  turn: number;
  locationId: string | null;
  runningSummary: string;
  stage: VisualInstruction | null;
  shownIllustrationIds: string[];
  pendingChoices: string[];
  createdAt: string;
  lastPlayedAt: string;
  /** The story this one was branched from, if any. */
  parentId?: string | null;
  /** Set when the story has reached an ending (status "completed"). */
  ending?: StoryEnding | null;
};

export type StoryState = {
  session: StorySessionInfo;
  snapshot: StorySnapshot;
  messages: StoryMessage[];
  characters: CharacterPlayState[];
  relationships: RelationshipState[];
  flags: Record<string, string>;
  consequences: Consequence[];
  memories: StoryMemory[];
  events: StoryEvent[];
  /** Oldest first; the last one is the current chapter. */
  chapters: StoryChapter[];
  npcRelationships: NpcRelationshipState[];
  /** Named points the player saved, newest first. Loading one branches from its turn. */
  saves?: StorySave[];
  /** Demo store only: state after each turn, for branching from earlier turns. */
  turnSnapshots?: TurnSnapshot[];
};

export type StorySave = { id: string; name: string; turn: number; preview: string; createdAt: string };

/**
 * The parts of a story that change in place, as they were right after a
 * turn. Saved every turn so a story can be branched from an earlier point;
 * everything else (messages, memories, events) is filtered by turn.
 */
export type TurnSnapshot = {
  turn: number;
  session: Pick<StorySessionInfo, "locationId" | "runningSummary" | "stage" | "shownIllustrationIds" | "pendingChoices" | "status" | "ending">;
  characters: CharacterPlayState[];
  relationships: RelationshipState[];
  npcRelationships: NpcRelationshipState[];
  flags: Record<string, string>;
  consequences: Consequence[];
  chapters: StoryChapter[];
};

export const ENDING_KINDS = ["happy", "bittersweet", "tragic", "open"] as const;
export type EndingKind = (typeof ENDING_KINDS)[number];
export type StoryEnding = { title: string; kind: EndingKind; epilogue: string; turn: number };
export const ENDING_LABEL: Record<EndingKind, string> = {
  happy: "Happy ending",
  bittersweet: "Bittersweet ending",
  tragic: "Tragic ending",
  open: "Open ending",
};
/** Badge tone per ending kind. */
export const ENDING_TONE = { happy: "success", bittersweet: "gold", tragic: "violet", open: "accent" } as const satisfies Record<EndingKind, string>;
