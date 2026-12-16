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
 *   - SupabaseRepository relies on RLS (the client carries the user's JWT).
 *   - DemoRepository keeps one JSON document per demo user on disk.
 *
 * Phase 2+ extends this interface (character/scenario CRUD, sessions...).
 */
export interface DataRepository {
  readonly kind: "supabase" | "demo";
  getProfile(): Promise<Profile>;
  updateProfile(update: ProfileUpdate): Promise<Profile>;
  listCharacters(opts?: { limit?: number }): Promise<CharacterSummary[]>;
  listScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  listPublicScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  listSessions(opts?: { limit?: number }): Promise<StorySessionSummary[]>;
  counts(): Promise<LibraryCounts>;
}
