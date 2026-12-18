import type { CastMember, ProtagonistInput, RelationshipType, ScenarioLocation, IllustrationLink, WorldFact, Pacing } from "@/lib/data/schemas";
import type { VisualInstruction } from "@/lib/visuals/resolve";

/**
 * Story (play) domain. A session is one playthrough of a scenario. Its state
 * lives in the database (or the demo store) and is read back every turn:
 * relationships, memories, events, flags and pending consequences are what
 * make earlier choices change later scenes.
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
export const MAX_SAVES = 30;

/** The text shown with a save: the last line said at that point. */
export function savePreview(messages: StoryMessage[]): string {
  const m = [...messages].reverse().find((x) => x.kind === "dialogue" || x.kind === "narration");
  return m ? `${m.kind === "dialogue" && m.speakerName ? `${m.speakerName}: ` : ""}${m.content}`.slice(0, 300) : "";
}

/** Everything a turn changes, already validated against the current state. */
export type TurnDelta = {
  turn: number;
  playerInput: { text: string; wasFreeText: boolean; offeredChoices: string[] } | null;
  beats: Omit<StoryMessage, "seq" | "turn">[];
  choices: string[];
  stage: VisualInstruction;
  locationId: string | null;
  shownIllustrationId: string | null;
  presence: { characterId: string; isPresent: boolean }[];
  moods: { characterId: string; mood: string }[];
  /** Characters who came or went this turn on their own account, with why. */
  movements: { characterId: string; entered: boolean; reason: string }[];
  /** Updated goals / whereabouts (empty string = unchanged). */
  agendas: { characterId: string; goal: string; whereabouts: string }[];
  relationshipChanges: { characterId: string; dimension: RelationshipDimension; amount: number; reason: string }[];
  npcRelationshipChanges: { fromId: string; toId: string; dimension: RelationshipDimension; amount: number; reason: string }[];
  memories: Omit<StoryMemory, "id" | "turn">[];
  event: Omit<StoryEvent, "id" | "turn" | "knowledge"> | null;
  /** eventId null = this turn's new event. */
  knowledgeUpdates: { eventId: string | null; characterId: string; how: Exclude<KnowledgeHow, "witnessed">; believedVersion: string | null }[];
  flags: { key: string; value: string }[];
  newConsequences: { description: string; triggerCondition: string; earliestTurn: number }[];
  firedConsequenceIds: string[];
  summary: string | null;
  /** Closes the current chapter; the next one starts on the following turn. */
  chapterEnd: { title: string; summary: string } | null;
  /** Ends the story. */
  ending: Omit<StoryEnding, "turn"> | null;
  /** Old minor memories merged into one summary this turn (they stay in storage, inactive). */
  consolidation: MemoryConsolidation | null;
};

export type StoryInit = {
  title: string;
  snapshot: StorySnapshot;
  relationships: RelationshipState[];
  characters: CharacterPlayState[];
  locationId: string | null;
};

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

export function takeSnapshot(s: StoryState): TurnSnapshot {
  return structuredClone({
    turn: s.session.turn,
    session: {
      locationId: s.session.locationId,
      runningSummary: s.session.runningSummary,
      stage: s.session.stage,
      shownIllustrationIds: s.session.shownIllustrationIds,
      pendingChoices: s.session.pendingChoices,
      status: s.session.status,
      ending: s.session.ending ?? null,
    },
    characters: s.characters,
    relationships: s.relationships,
    npcRelationships: s.npcRelationships,
    flags: s.flags,
    consequences: s.consequences,
    chapters: s.chapters,
  });
}

/** The story as it was right after `snap.turn`: later messages, memories and events are dropped. */
export function rewindTo(s: StoryState, snap: TurnSnapshot): StoryState {
  const c = structuredClone(s);
  const t = snap.turn;
  Object.assign(c.session, structuredClone(snap.session), { turn: t });
  c.session.status = snap.session.status ?? "active";
  c.session.ending = snap.session.ending ?? null;
  c.messages = c.messages.filter((m) => m.turn <= t);
  c.memories = c.memories.filter((m) => m.turn <= t);
  // Memories merged into a summary after this turn are active again (the summary is gone).
  for (const m of c.memories) if (m.supersededAtTurn !== undefined && m.supersededAtTurn > t) delete m.supersededAtTurn;
  c.events = c.events.filter((e) => e.turn <= t);
  for (const e of c.events) e.knowledge = (e.knowledge ?? []).filter((k) => (k.turn ?? e.turn) <= t);
  c.characters = structuredClone(snap.characters);
  c.relationships = structuredClone(snap.relationships);
  c.npcRelationships = structuredClone(snap.npcRelationships);
  c.flags = structuredClone(snap.flags);
  c.consequences = structuredClone(snap.consequences);
  c.chapters = structuredClone(snap.chapters);
  return c;
}

export class StoryConflictError extends Error {
  constructor() {
    super("This story moved on in another tab. Reload to continue.");
    this.name = "StoryConflictError";
  }
}

export type MemoryConsolidation = {
  characterId: string;
  memoryIds: string[];
  content: string;
  keywords: string[];
  importance: number;
  aboutProtagonist: boolean;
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
/** The storyteller may not end a story before this turn. */
export const MIN_ENDING_TURNS = 8;

/** A chapter must run at least this many turns before the storyteller may close it. */
export const MIN_CHAPTER_TURNS = 4;

export function currentChapter(state: Pick<StoryState, "chapters">): StoryChapter {
  return state.chapters.at(-1) ?? { index: 1, title: "", summary: "", status: "active", startedTurn: 1 };
}

/** Starting relationship values for each relationship type. */
export const RELATIONSHIP_PRESETS: Record<RelationshipType, Partial<RelationshipValues> & { label: string }> = {
  strangers: { label: "Strangers" },
  acquaintances: { label: "Acquaintances", friendship: 10, trust: 5 },
  friends: { label: "Friends", friendship: 45, trust: 30, affection: 15 },
  childhood_friends: { label: "Childhood friends", friendship: 55, trust: 45, affection: 25 },
  rivals: { label: "Rivals", rivalry: 45, respect: 15, friendship: -5 },
  enemies: { label: "Enemies", hostility: 50, trust: -35, friendship: -30 },
  romantic_partners: { label: "Partners", romance: 60, affection: 55, trust: 40, friendship: 30 },
  family: { label: "Family", affection: 50, trust: 40, friendship: 30 },
  colleagues: { label: "Classmates", friendship: 15, respect: 10 },
  custom: { label: "It's complicated" },
};

export function initialRelationship(characterId: string, type: RelationshipType): RelationshipState {
  const preset = RELATIONSHIP_PRESETS[type] ?? RELATIONSHIP_PRESETS.strangers;
  const values = Object.fromEntries(RELATIONSHIP_DIMENSIONS.map((d) => [d, (preset[d] as number | undefined) ?? 0])) as RelationshipValues;
  return { characterId, label: preset.label, ...values };
}

export function emptyValues(): RelationshipValues {
  return Object.fromEntries(RELATIONSHIP_DIMENSIONS.map((d) => [d, 0])) as RelationshipValues;
}

export function clampDimension(d: RelationshipDimension, v: number) {
  return Math.max(UNSIGNED_DIMENSIONS.has(d) ? 0 : -100, Math.min(100, Math.round(v)));
}
