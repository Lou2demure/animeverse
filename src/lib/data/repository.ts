import type { Character, CharacterImage, CharacterInput, ImageMeta, Scenario, ScenarioInput } from "./schemas";
import type {
  CharacterSummary,
  LibraryCounts,
  Profile,
  ProfileUpdate,
  ScenarioSummary,
  StorySessionSummary,
} from "./types";

/**
 * User-scoped data access. Each implementation only ever reads/writes the
 * signed-in user's data:
 *   - SupabaseRepository relies on RLS (the client carries the user's JWT)
 *     and uses SQL functions for multi-table saves (one transaction).
 *   - DemoRepository keeps one JSON document per demo user on disk.
 *
 * File bytes are not handled here; see lib/services (repo + storage).
 */
export interface DataRepository {
  readonly kind: "supabase" | "demo";

  // profile
  getProfile(): Promise<Profile>;
  updateProfile(update: ProfileUpdate): Promise<Profile>;

  // characters
  listCharacters(opts?: { limit?: number }): Promise<CharacterSummary[]>;
  getCharacter(id: string): Promise<Character | null>;
  /** Creates when id is null. Returns the character id. */
  saveCharacter(id: string | null, input: CharacterInput): Promise<string>;
  /** Copies the character and profile, not images. Returns the new id. */
  duplicateCharacter(id: string): Promise<string>;
  deleteCharacter(id: string): Promise<void>;

  // character reference images (metadata only)
  addCharacterImage(characterId: string, storagePath: string, meta: ImageMeta): Promise<CharacterImage>;
  updateCharacterImage(characterId: string, imageId: string, meta: Partial<ImageMeta>): Promise<void>;
  setPrimaryImage(characterId: string, imageId: string): Promise<void>;
  deleteCharacterImage(characterId: string, imageId: string): Promise<void>;

  // scenarios
  listScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  listPublicScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  getScenario(id: string): Promise<Scenario | null>;
  saveScenario(id: string | null, input: ScenarioInput): Promise<string>;
  duplicateScenario(id: string): Promise<string>;
  deleteScenario(id: string): Promise<void>;

  // stories
  listSessions(opts?: { limit?: number }): Promise<StorySessionSummary[]>;
  counts(): Promise<LibraryCounts>;
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}
