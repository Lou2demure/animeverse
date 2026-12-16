import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NotFoundError, type DataRepository } from "./repository";
import {
  backgroundSchema,
  behaviorSchema,
  characterInputSchema,
  defaultRelationshipSchema,
  imageMetaSchema,
  personalitySchema,
  scenarioInputSchema,
  visualTraitsSchema,
  type Character,
  type CharacterImage,
  type CharacterInput,
  type ImageMeta,
  type Scenario,
  type ScenarioInput,
} from "./schemas";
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

function fail(context: string, error: { message: string; code?: string } | null): never {
  if (error?.code === "P0002") throw new NotFoundError(context);
  throw new Error(`${context}: ${error?.message ?? "unknown error"}`);
}

/** Parse jsonb with schema defaults; never let a malformed row crash a page. */
function lenient<T>(schema: { safeParse(v: unknown): { success: boolean; data?: T } ; parse(v: unknown): T }, raw: unknown): T {
  const r = schema.safeParse(raw ?? {});
  return r.success ? (r.data as T) : schema.parse({});
}

type ImageRow = {
  id: string;
  storage_path: string;
  category: CharacterImage["category"];
  label: string;
  description: string;
  extracted_description: string | null;
  is_primary: boolean;
  sort_order: number;
  created_at: string;
};

function toImage(r: ImageRow): CharacterImage {
  return {
    id: r.id,
    storagePath: r.storage_path,
    category: r.category,
    label: r.label,
    description: r.description,
    extractedDescription: r.extracted_description,
    isPrimary: r.is_primary,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

const CHARACTER_SELECT =
  "id, name, age, gender, species, occupation, appearance, identifying_details, tagline, folder, tags, created_at, updated_at, " +
  "character_profiles(personality, background, behavior, default_relationship, extracted_visual_traits), " +
  "character_images(id, storage_path, category, label, description, extracted_description, is_primary, sort_order, created_at)";

const SCENARIO_SELECT =
  "id, title, description, setting, world_building, premise, opening_situation, initial_conflict, tone, pacing, genres, custom_genres, builder_mode, status, protagonist_id, created_at, updated_at, " +
  "protagonists(mode, name, age, pronouns, appearance, personality, backstory, skills, abilities, details), " +
  "scenario_characters(character_id, role, relationship_to_protagonist, relationship_notes, present_at_start, sort_order), " +
  "scenario_character_relationships(from_character_id, to_character_id, label, description), " +
  "world_facts(category, title, content, is_active)";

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
      .select("id, name, tagline, occupation, tags, folder, updated_at, character_images(storage_path, is_primary)")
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
      folder: c.folder,
      imageCount: (c.character_images as unknown[] | null)?.length ?? 0,
      primaryImagePath:
        (c.character_images as { storage_path: string; is_primary: boolean }[] | null)?.find(
          (i) => i.is_primary,
        )?.storage_path ?? null,
      updatedAt: c.updated_at,
    }));
  }


  // ---- characters ----------------------------------------------------------
  async getCharacter(id: string): Promise<Character | null> {
    const { data, error } = await this.db.from("characters").select(CHARACTER_SELECT).eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (error) fail("Load character", error);
    if (!data) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = data as any;
    const profile = Array.isArray(row.character_profiles) ? row.character_profiles[0] : row.character_profiles;
    return {
      id: row.id,
      name: row.name,
      age: row.age,
      gender: row.gender,
      species: row.species,
      occupation: row.occupation,
      appearance: row.appearance,
      identifyingDetails: row.identifying_details,
      tagline: row.tagline,
      folder: row.folder,
      tags: row.tags ?? [],
      personality: lenient(personalitySchema, profile?.personality),
      background: lenient(backgroundSchema, profile?.background),
      behavior: lenient(behaviorSchema, profile?.behavior),
      defaultRelationship: lenient(defaultRelationshipSchema, profile?.default_relationship),
      extractedVisualTraits: lenient(visualTraitsSchema, profile?.extracted_visual_traits),
      images: ((row.character_images ?? []) as ImageRow[]).map(toImage).sort((a, b) => a.sortOrder - b.sortOrder),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async saveCharacter(id: string | null, input: CharacterInput) {
    const p = characterInputSchema.parse(input);
    const { data, error } = await this.db.rpc("save_character", { p_id: id, p });
    if (error) fail("Character", error);
    return data as string;
  }

  async duplicateCharacter(id: string) {
    const { data, error } = await this.db.rpc("duplicate_character", { p_id: id });
    if (error) fail("Character", error);
    return data as string;
  }

  async deleteCharacter(id: string) {
    const { data, error } = await this.db.from("characters").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete character", error);
    if (!data?.length) throw new NotFoundError("Character");
  }

  async addCharacterImage(characterId: string, storagePath: string, meta: ImageMeta) {
    const m = imageMetaSchema.parse(meta);
    const { count } = await this.db
      .from("character_images")
      .select("id", { count: "exact", head: true })
      .eq("character_id", characterId);
    const { data, error } = await this.db
      .from("character_images")
      .insert({
        character_id: characterId,
        owner_id: this.userId,
        storage_path: storagePath,
        category: m.category,
        label: m.label,
        description: m.description,
        extracted_description: m.extractedDescription,
        is_primary: (count ?? 0) === 0,
        sort_order: count ?? 0,
      })
      .select("id, storage_path, category, label, description, extracted_description, is_primary, sort_order, created_at")
      .single<ImageRow>();
    if (error?.code === "23503") throw new NotFoundError("Character");
    if (error || !data) fail("Add image", error);
    await this.touchCharacter(characterId);
    return toImage(data);
  }

  async updateCharacterImage(characterId: string, imageId: string, meta: Partial<ImageMeta>) {
    const m = imageMetaSchema.partial().parse(meta);
    const patch: Record<string, unknown> = {};
    if (m.category !== undefined) patch.category = m.category;
    if (m.label !== undefined) patch.label = m.label;
    if (m.description !== undefined) patch.description = m.description;
    if (m.extractedDescription !== undefined) patch.extracted_description = m.extractedDescription;
    const { data, error } = await this.db
      .from("character_images")
      .update(patch)
      .eq("id", imageId)
      .eq("character_id", characterId)
      .select("id");
    if (error) fail("Update image", error);
    if (!data?.length) throw new NotFoundError("Image");
  }

  async setPrimaryImage(characterId: string, imageId: string) {
    const { data: target } = await this.db.from("character_images").select("id").eq("id", imageId).eq("character_id", characterId).maybeSingle();
    if (!target) throw new NotFoundError("Image");
    const off = await this.db.from("character_images").update({ is_primary: false }).eq("character_id", characterId).eq("is_primary", true);
    if (off.error) fail("Set primary image", off.error);
    const on = await this.db.from("character_images").update({ is_primary: true }).eq("id", imageId);
    if (on.error) fail("Set primary image", on.error);
    await this.touchCharacter(characterId);
  }

  async deleteCharacterImage(characterId: string, imageId: string) {
    const { data, error } = await this.db
      .from("character_images")
      .delete()
      .eq("id", imageId)
      .eq("character_id", characterId)
      .select("is_primary");
    if (error) fail("Delete image", error);
    if (!data?.length) throw new NotFoundError("Image");
    if (data[0].is_primary) {
      const { data: next } = await this.db
        .from("character_images")
        .select("id")
        .eq("character_id", characterId)
        .order("sort_order")
        .limit(1)
        .maybeSingle();
      if (next) await this.db.from("character_images").update({ is_primary: true }).eq("id", next.id);
    }
    await this.touchCharacter(characterId);
  }

  private async touchCharacter(id: string) {
    await this.db.from("characters").update({ updated_at: new Date().toISOString() }).eq("id", id);
  }

  // ---- scenarios -----------------------------------------------------------
  async getScenario(id: string): Promise<Scenario | null> {
    const { data, error } = await this.db.from("scenarios").select(SCENARIO_SELECT).eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (error) fail("Load scenario", error);
    if (!data) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = data as any;
    const prot = Array.isArray(r.protagonists) ? r.protagonists[0] : r.protagonists;
    const input = scenarioInputSchema.safeParse({
      title: r.title,
      description: r.description,
      setting: r.setting,
      worldBuilding: r.world_building,
      premise: r.premise,
      openingSituation: r.opening_situation,
      initialConflict: r.initial_conflict,
      tone: r.tone,
      pacing: r.pacing,
      genres: r.genres ?? [],
      customGenres: r.custom_genres ?? [],
      builderMode: r.builder_mode,
      // Read back as draft-shaped so a later schema change can't hide data;
      // status is restored below.
      status: "draft",
      protagonist: prot
        ? {
            mode: prot.mode,
            name: prot.name,
            age: prot.age,
            pronouns: prot.pronouns,
            appearance: prot.appearance,
            personality: prot.personality,
            backstory: prot.backstory,
            skills: prot.skills ?? [],
            abilities: prot.abilities ?? [],
            otherDetails: prot.details?.otherDetails ?? "",
          }
        : null,
      cast: ((r.scenario_characters ?? []) as Record<string, unknown>[])
        .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
        .map((c) => ({
          characterId: c.character_id,
          role: c.role,
          relationshipToProtagonist: c.relationship_to_protagonist,
          relationshipNotes: c.relationship_notes,
          presentAtStart: c.present_at_start,
        })),
      npcRelationships: ((r.scenario_character_relationships ?? []) as Record<string, unknown>[]).map((x) => ({
        fromCharacterId: x.from_character_id,
        toCharacterId: x.to_character_id,
        label: x.label,
        description: x.description,
      })),
      worldFacts: ((r.world_facts ?? []) as Record<string, unknown>[])
        .filter((f) => f.is_active)
        .map((f) => ({ category: f.category, title: f.title, content: f.content })),
    });
    if (!input.success) fail("Load scenario", { message: input.error.message });
    return {
      ...input.data,
      status: r.status === "ready" ? "ready" : "draft",
      id: r.id,
      protagonistId: r.protagonist_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async saveScenario(id: string | null, input: ScenarioInput) {
    const p = scenarioInputSchema.parse(input);
    const { data, error } = await this.db.rpc("save_scenario", { p_id: id, p });
    if (error?.code === "23503") throw new NotFoundError("Cast character");
    if (error) fail("Scenario", error);
    return data as string;
  }

  async duplicateScenario(id: string) {
    const { data, error } = await this.db.rpc("duplicate_scenario", { p_id: id });
    if (error) fail("Scenario", error);
    return data as string;
  }

  async deleteScenario(id: string) {
    const { data, error } = await this.db.from("scenarios").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete scenario", error);
    if (!data?.length) throw new NotFoundError("Scenario");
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
