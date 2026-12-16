import type { StorySave, StoryState } from "./types";

/**
 * What the play screen is allowed to see. Character sheets, secrets and
 * pending consequences stay on the server: the player only learns them
 * through the story.
 */
export type PlayView = {
  session: StoryState["session"];
  protagonistName: string;
  cast: { characterId: string; name: string; role: string }[];
  locations: { id: string; name: string }[];
  messages: StoryState["messages"];
  characters: StoryState["characters"];
  relationships: StoryState["relationships"];
  memories: StoryState["memories"];
  events: StoryState["events"];
  flags: StoryState["flags"];
  chapters: StoryState["chapters"];
  npcRelationships: StoryState["npcRelationships"];
  saves: StorySave[];
  pendingThreads: number;
};

export function toPlayView(state: StoryState): PlayView {
  return {
    session: state.session,
    protagonistName: state.snapshot.protagonist.name,
    cast: state.snapshot.cast.map((c) => ({ characterId: c.characterId, name: c.name, role: c.role })),
    locations: state.snapshot.locations.map((l) => ({ id: l.id, name: l.name })),
    messages: state.messages,
    characters: state.characters,
    relationships: state.relationships,
    memories: state.memories,
    events: state.events,
    flags: state.flags,
    chapters: state.chapters,
    npcRelationships: state.npcRelationships,
    saves: state.saves ?? [],
    pendingThreads: state.consequences.filter((c) => c.status === "pending").length,
  };
}
