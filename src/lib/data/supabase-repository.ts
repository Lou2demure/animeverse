import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DataRepository } from "./repository";
import {
  parseSettings,
  userSettingsSchema,
  type CharacterSummary,
  type Profile,
  type ProfileUpdate,
  type ScenarioSummary,
  type StorySessionSummary,
} from "./types";

type ProfileRow = {
  id: string;
  display_name: string;
  avatar_path: string | null;
  settings: unknown;
  created_at: string;
};

function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    displayName: row.display_name,
    avatarPath: row.avatar_path,
    settings: parseSettings(row.settings),
    createdAt: row.created_at,
  };
}

function fail(context: string, error: { message: string } | null): never {
  throw new Error(`${context}: ${error?.message ?? "unknown error"}`);
}

/** All queries run with the user's JWT, so RLS scopes them to that user. */
export class SupabaseRepository implements DataRepository {
  readonly kind = "supabase" as const;

  constructor(
    private readonly db: SupabaseClient,
    private readonly userId: string,
  ) {}

  async getProfile() {
    const { data, error } = await this.db
      .from("profiles")
      .select("id, display_name, avatar_path, settings, created_at")
      .eq("id", this.userId)
      .single<ProfileRow>();
    if (error || !data) fail("Load profile", error);
    return toProfile(data);
  }

  async updateProfile(update: ProfileUpdate) {
    const current = await this.getProfile();
    const patch: Record<string, unknown> = {};
    if (update.displayName) patch.display_name = update.displayName;
    if (update.settings) {
      patch.settings = userSettingsSchema.parse({ ...current.settings, ...update.settings });
    }
    const { data, error } = await this.db
      .from("profiles")
      .update(patch)
      .eq("id", this.userId)
      .select("id, display_name, avatar_path, settings, created_at")
      .single<ProfileRow>();
    if (error || !data) fail("Update profile", error);
    return toProfile(data);
  }

  async listCharacters({ limit = 50 } = {}): Promise<CharacterSummary[]> {
    const { data, error } = await this.db
      .from("characters")
      .select("id, name, tagline, occupation, tags, updated_at, character_images(storage_path, is_primary)")
      .eq("owner_id", this.userId)
      .eq("is_archived", false)
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) fail("List characters", error);
    return (data ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      tagline: c.tagline,
      occupation: c.occupation,
      tags: c.tags ?? [],
      primaryImagePath:
        (c.character_images as { storage_path: string; is_primary: boolean }[] | null)?.find(
          (i) => i.is_primary,
        )?.storage_path ?? null,
      updatedAt: c.updated_at,
    }));
  }

  private async scenarios(query: "own" | "public", limit: number): Promise<ScenarioSummary[]> {
    let q = this.db
      .from("scenarios")
      .select("id, title, description, genres, custom_genres, status, updated_at, scenario_characters(count)")
      .order("updated_at", { ascending: false })
      .limit(limit);
    q =
      query === "own"
        ? q.eq("owner_id", this.userId).neq("status", "archived")
        : q.eq("visibility", "public").eq("status", "ready").neq("owner_id", this.userId);
    const { data, error } = await q;
    if (error) fail("List scenarios", error);
    return (data ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      genres: [...(s.genres ?? []), ...(s.custom_genres ?? [])],
      status: s.status,
      characterCount: (s.scenario_characters as { count: number }[] | null)?.[0]?.count ?? 0,
      updatedAt: s.updated_at,
    }));
  }

  listScenarios({ limit = 50 } = {}) {
    return this.scenarios("own", limit);
  }

  listPublicScenarios({ limit = 12 } = {}) {
    return this.scenarios("public", limit);
  }

  async listSessions({ limit = 50 } = {}): Promise<StorySessionSummary[]> {
    const { data, error } = await this.db
      .from("story_sessions")
      .select("id, title, status, message_count, last_played_at, scenarios(title), chapters!story_sessions_current_chapter_id_fkey(index)")
      .eq("owner_id", this.userId)
      .order("last_played_at", { ascending: false })
      .limit(limit);
    if (error) fail("List stories", error);
    return (data ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      scenarioTitle: (s.scenarios as unknown as { title: string } | null)?.title ?? null,
      status: s.status,
      chapterIndex: (s.chapters as unknown as { index: number } | null)?.index ?? null,
      messageCount: s.message_count,
      lastPlayedAt: s.last_played_at,
    }));
  }

  async counts() {
    const count = async (table: string, extra?: (q: ReturnType<typeof this.base>) => unknown) => {
      let q = this.base(table);
      if (extra) q = extra(q) as typeof q;
      const { count, error } = await q;
      if (error) fail(`Count ${table}`, error);
      return count ?? 0;
    };
    const [characters, scenarios, stories] = await Promise.all([
      count("characters", (q) => q.eq("is_archived", false)),
      count("scenarios", (q) => q.neq("status", "archived")),
      count("story_sessions"),
    ]);
    return { characters, scenarios, stories };
  }

  private base(table: string) {
    return this.db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("owner_id", this.userId);
  }
}
