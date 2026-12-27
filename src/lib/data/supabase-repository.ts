import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/utils/errors";
import { NotFoundError, type AssetUsage, type DataRepository, type TurnStage } from "./repository";
import type { RecordingSummary, StoredRecording } from "@/lib/replay/format";
import type { VisualInstruction } from "@/lib/visuals/resolve";
import {
  countBlocks,
  MAX_SCRIPTS,
  parsePosition,
  SCRIPT_FORMAT_VERSION,
  scriptInputSchema,
  type SaveScriptResult,
  type ScriptInput,
  type ScriptPosition,
  type ScriptSummary,
  type StoredScript,
} from "@/lib/scripts/format";
import {
  audioMetaSchema,
  parseLocationAudio,
  type AudioAsset,
  type StoredAudioCategory,
  type AudioMetaPatch,
  audioMetaPatchSchema,
  type AudioMeta,
  type SceneAudioCatalog,
  type StoredAudioFile,
} from "@/lib/audio/schemas";
import { isVoiceEmotion } from "@/lib/voice/emotions";
import { dialogueThemeSchema, parseCharacterDisplay, parseLocationDisplay, type StageDisplay } from "@/lib/visuals/display";
import type { EndingKind, KnowledgeHow, StorySnapshot, StoryState } from "@/lib/story/types";
import {
  backgroundSchema,
  behaviorSchema,
  characterInputSchema,
  defaultRelationshipSchema,
  imageMetaSchema,
  personalitySchema,
  scenarioInputSchema,
  visualTraitsSchema,
  assetPackInputSchema,
  type AssetPack,
  type AssetPackInput,
  type PackItem,
  type Background,
  type Character,
  type CharacterImage,
  type Illustration,
  type CharacterInput,
  type ImageMeta,
  type LibraryAsset,
  type LibraryKind,
  type LibraryMeta,
  libraryMetaSchema,
  type Scenario,
  type ScenarioInput,
  type StoredImageFile,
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

const PACK_COLS = "id, name, description, created_at, updated_at, asset_pack_items(position, character_id, background_id, illustration_id)";

type PackRow = {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
  asset_pack_items: { position: number; character_id: string | null; background_id: string | null; illustration_id: string | null }[] | null;
};

function toPack(row: unknown): AssetPack {
  const r = row as PackRow;
  const items: PackItem[] = [...(r.asset_pack_items ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((i) =>
      i.character_id
        ? { kind: "character" as const, id: i.character_id }
        : i.background_id
          ? { kind: "background" as const, id: i.background_id }
          : { kind: "illustration" as const, id: i.illustration_id! },
    );
  return { id: r.id, name: r.name, description: r.description, items, createdAt: r.created_at, updatedAt: r.updated_at };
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

const FILE_COLS = "storage_path, thumbnail_path, width, height, content_type, byte_size, has_alpha";
const IMAGE_COLS = `id, category, label, description, extracted_description, expression, pose, outfit, tags, is_primary, sort_order, created_at, ${FILE_COLS}`;
const LIBRARY_COLS = {
  background: `id, name, description, category, time_of_day, tags, created_at, updated_at, ${FILE_COLS}`,
  illustration: `id, name, description, tags, character_ids, created_at, updated_at, ${FILE_COLS}`,
} as const;
const LIBRARY_TABLE = { background: "backgrounds", illustration: "illustrations" } as const;
const AUDIO_BASE_COLS = "id, name, category, tags, storage_path, content_type, byte_size, duration_ms, content_hash, created_at, updated_at";
const AUDIO_COLS = `${AUDIO_BASE_COLS}, character_id, voice_emotion`;
/** Postgres "undefined column": the voice migration (0024) isn't applied yet. */
const isMissingColumn = (e: { code?: string } | null) => e?.code === "42703";

function toAudioAsset(row: unknown): AudioAsset {
  const r = row as Record<string, unknown>;
  return {
    id: r.id as string,
    name: r.name as string,
    category: (["music", "ui", "ambience", "voice", "dialogue"].includes(r.category as string) ? r.category : "music") as StoredAudioCategory,
    tags: (r.tags as string[]) ?? [],
    characterId: (r.character_id as string | null | undefined) ?? null,
    emotion: isVoiceEmotion(r.voice_emotion) ? r.voice_emotion : null,
    storagePath: r.storage_path as string,
    contentType: r.content_type as string,
    byteSize: Number(r.byte_size) || 0,
    durationMs: r.duration_ms == null ? null : Number(r.duration_ms),
    contentHash: r.content_hash as string,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function audioFileRow(f: StoredAudioFile) {
  return { storage_path: f.storagePath, content_type: f.contentType, byte_size: f.byteSize, duration_ms: f.durationMs, content_hash: f.contentHash };
}

type FileRow = {
  storage_path: string;
  thumbnail_path: string | null;
  width: number | null;
  height: number | null;
  content_type: string | null;
  byte_size: number | null;
  has_alpha: boolean | null;
};

function toFile(r: FileRow): StoredImageFile {
  return {
    storagePath: r.storage_path,
    thumbnailPath: r.thumbnail_path,
    width: r.width,
    height: r.height,
    contentType: r.content_type,
    byteSize: r.byte_size,
    hasAlpha: !!r.has_alpha,
  };
}

function fileRow(f: StoredImageFile): FileRow {
  return {
    storage_path: f.storagePath,
    thumbnail_path: f.thumbnailPath,
    width: f.width,
    height: f.height,
    content_type: f.contentType,
    byte_size: f.byteSize,
    has_alpha: f.hasAlpha,
  };
}

type ImageRow = FileRow & {
  id: string;
  category: CharacterImage["category"];
  label: string;
  description: string;
  extracted_description: string | null;
  expression: string | null;
  pose: string | null;
  outfit: string | null;
  tags: string[] | null;
  is_primary: boolean;
  sort_order: number;
  created_at: string;
};

function toImage(r: ImageRow): CharacterImage {
  return {
    id: r.id,
    ...toFile(r),
    category: r.category,
    label: r.label,
    description: r.description,
    extractedDescription: r.extracted_description,
    expression: r.expression,
    pose: r.pose,
    outfit: r.outfit,
    tags: r.tags ?? [],
    isPrimary: r.is_primary,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toLibraryAsset(kind: LibraryKind, r: any): Background | Illustration {
  const base = { id: r.id, ...toFile(r), name: r.name, description: r.description, tags: r.tags ?? [], createdAt: r.created_at, updatedAt: r.updated_at };
  return kind === "background"
    ? { ...base, category: r.category, timeOfDay: r.time_of_day }
    : { ...base, characterIds: r.character_ids ?? [] };
}

const CHARACTER_SELECT =
  "id, name, age, gender, species, occupation, appearance, identifying_details, tagline, folder, tags, display, created_at, updated_at, " +
  "character_profiles(personality, background, behavior, default_relationship, extracted_visual_traits), " +
  `character_images(${IMAGE_COLS})`;

const SCENARIO_SELECT =
  "id, title, description, setting, world_building, premise, opening_situation, initial_conflict, tone, pacing, genres, custom_genres, builder_mode, status, protagonist_id, dialogue_theme, created_at, updated_at, " +
  "protagonists(mode, name, age, pronouns, appearance, personality, backstory, skills, abilities, details), " +
  "scenario_characters(character_id, role, relationship_to_protagonist, relationship_notes, present_at_start, sort_order), " +
  "scenario_character_relationships(from_character_id, to_character_id, label, description), " +
  "world_facts(category, title, content, is_active), " +
  "scenario_locations(id, name, description, background_id, is_default, sort_order, character_display), " +
  "scenario_illustrations(illustration_id, trigger, condition, character_ids, chapter, location_id, play_once, sort_order)";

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
      .select("id, name, tagline, occupation, tags, folder, updated_at, character_images(storage_path, thumbnail_path, is_primary)")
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
      primaryImagePath: (() => {
        const p = (c.character_images as { storage_path: string; thumbnail_path: string | null; is_primary: boolean }[] | null)?.find((i) => i.is_primary);
        return p ? (p.thumbnail_path ?? p.storage_path) : null;
      })(),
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
      display: parseCharacterDisplay(row.display),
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

  async getStageDisplay(scenarioId: string | null, characterIds: string[]): Promise<StageDisplay> {
    const [chars, scen] = await Promise.all([
      characterIds.length
        ? this.db.from("characters").select("id, display").in("id", characterIds).eq("owner_id", this.userId)
        : Promise.resolve({ data: [], error: null }),
      scenarioId
        ? this.db.from("scenarios").select("dialogue_theme, scenario_locations(id, character_display)").eq("id", scenarioId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (chars.error) fail("Load display settings", chars.error);
    if (scen.error) fail("Load display settings", scen.error);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = scen.data as any;
    return {
      theme: s && dialogueThemeSchema.safeParse(s.dialogue_theme).success ? s.dialogue_theme : null,
      characters: Object.fromEntries(((chars.data ?? []) as { id: string; display: unknown }[]).map((c) => [c.id, parseCharacterDisplay(c.display)])),
      locations: Object.fromEntries(
        ((s?.scenario_locations ?? []) as { id: string; character_display: unknown }[]).map((l) => [l.id, parseLocationDisplay(l.character_display)]),
      ),
    };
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

  async listAllCharacterImages(characterIds?: string[]) {
    if (characterIds && !characterIds.length) return {};
    let q = this.db.from("character_images").select(`character_id, ${IMAGE_COLS}`).eq("owner_id", this.userId);
    if (characterIds) q = q.in("character_id", characterIds);
    const { data, error } = await q.order("sort_order").limit(5000);
    if (error) fail("List character images", error);
    const out: Record<string, CharacterImage[]> = {};
    for (const row of (data ?? []) as unknown as (ImageRow & { character_id: string })[]) {
      (out[row.character_id] ??= []).push(toImage(row));
    }
    return out;
  }

  async addCharacterImage(characterId: string, file: StoredImageFile, meta: ImageMeta) {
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
        ...fileRow(file),
        ...imagePatch(m),
        is_primary: (count ?? 0) === 0,
        sort_order: count ?? 0,
      })
      .select(IMAGE_COLS)
      .single<ImageRow>();
    if (error?.code === "23503") throw new NotFoundError("Character");
    if (error || !data) fail("Add image", error);
    await this.touchCharacter(characterId);
    return toImage(data);
  }

  async updateCharacterImage(characterId: string, imageId: string, meta: Partial<ImageMeta>) {
    const m = imageMetaSchema.partial().parse(meta);
    const { data, error } = await this.db
      .from("character_images")
      .update(imagePatch(m))
      .eq("id", imageId)
      .eq("character_id", characterId)
      .select("id");
    if (error) fail("Update image", error);
    if (!data?.length) throw new NotFoundError("Image");
  }

  async replaceCharacterImageFile(characterId: string, imageId: string, file: StoredImageFile) {
    const { data: prev } = await this.db
      .from("character_images")
      .select(FILE_COLS)
      .eq("id", imageId)
      .eq("character_id", characterId)
      .maybeSingle<FileRow>();
    if (!prev) throw new NotFoundError("Image");
    const { error } = await this.db.from("character_images").update(fileRow(file)).eq("id", imageId);
    if (error) fail("Replace image", error);
    await this.touchCharacter(characterId);
    return toFile(prev);
  }

  async moveCharacterImage(characterId: string, imageId: string, toCharacterId: string) {
    const { data: img } = await this.db
      .from("character_images")
      .select("id, is_primary")
      .eq("id", imageId)
      .eq("character_id", characterId)
      .maybeSingle();
    if (!img) throw new NotFoundError("Image");
    const { count } = await this.db
      .from("character_images")
      .select("id", { count: "exact", head: true })
      .eq("character_id", toCharacterId);
    const { error } = await this.db
      .from("character_images")
      .update({ character_id: toCharacterId, is_primary: (count ?? 0) === 0, sort_order: count ?? 0 })
      .eq("id", imageId);
    if (error?.code === "23503") throw new NotFoundError("Character");
    if (error) fail("Move image", error);
    if (img.is_primary) await this.promoteFirstImage(characterId);
    await Promise.all([this.touchCharacter(characterId), this.touchCharacter(toCharacterId)]);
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
    if (data[0].is_primary) await this.promoteFirstImage(characterId);
    await this.touchCharacter(characterId);
  }

  private async promoteFirstImage(characterId: string) {
    const { data: next } = await this.db
      .from("character_images")
      .select("id")
      .eq("character_id", characterId)
      .order("sort_order")
      .limit(1)
      .maybeSingle();
    if (next) await this.db.from("character_images").update({ is_primary: true }).eq("id", next.id);
  }

  // ---- background & illustration libraries ---------------------------------
  async listLibraryAssets<K extends LibraryKind>(kind: K) {
    const { data, error } = await this.db
      .from(LIBRARY_TABLE[kind])
      .select(LIBRARY_COLS[kind])
      .eq("owner_id", this.userId)
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) fail("List assets", error);
    return (data ?? []).map((r) => toLibraryAsset(kind, r)) as LibraryAsset<K>[];
  }

  async getLibraryAsset<K extends LibraryKind>(kind: K, id: string) {
    const { data, error } = await this.db.from(LIBRARY_TABLE[kind]).select(LIBRARY_COLS[kind]).eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (error) fail("Load asset", error);
    return data ? (toLibraryAsset(kind, data) as LibraryAsset<K>) : null;
  }

  async addLibraryAsset<K extends LibraryKind>(kind: K, file: StoredImageFile, meta: LibraryMeta<K>) {
    const m = libraryMetaSchema[kind].parse(meta) as Record<string, unknown>;
    const { data, error } = await this.db
      .from(LIBRARY_TABLE[kind])
      .insert({ owner_id: this.userId, ...fileRow(file), ...libraryPatch(m) })
      .select(LIBRARY_COLS[kind])
      .single();
    if (error || !data) fail("Add asset", error);
    return toLibraryAsset(kind, data) as LibraryAsset<K>;
  }

  async updateLibraryAsset<K extends LibraryKind>(kind: K, id: string, meta: Partial<LibraryMeta<K>>) {
    const m = (libraryMetaSchema[kind] as typeof libraryMetaSchema.background).partial().parse(meta) as Record<string, unknown>;
    const { data, error } = await this.db.from(LIBRARY_TABLE[kind]).update(libraryPatch(m)).eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Update asset", error);
    if (!data?.length) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
  }

  async replaceLibraryAssetFile(kind: LibraryKind, id: string, file: StoredImageFile) {
    const { data: prev } = await this.db.from(LIBRARY_TABLE[kind]).select(FILE_COLS).eq("id", id).eq("owner_id", this.userId).maybeSingle<FileRow>();
    if (!prev) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
    const { error } = await this.db.from(LIBRARY_TABLE[kind]).update(fileRow(file)).eq("id", id);
    if (error) fail("Replace asset", error);
    return toFile(prev);
  }

  async deleteLibraryAsset(kind: LibraryKind, id: string) {
    // FKs clear location backgrounds (SET NULL) and remove triggers (CASCADE).
    const { data, error } = await this.db.from(LIBRARY_TABLE[kind]).delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete asset", error);
    if (!data?.length) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
  }

  async listAssetUsage(): Promise<AssetUsage> {
    const [locs, ills] = await Promise.all([
      this.db.from("scenario_locations").select("id, name, background_id, scenario_id, scenarios(title)").eq("owner_id", this.userId),
      this.db.from("scenario_illustrations").select("illustration_id, trigger, scenario_id, scenarios(title)").eq("owner_id", this.userId),
    ]);
    if (locs.error) fail("Load asset usage", locs.error);
    if (ills.error) fail("Load asset usage", ills.error);
    const title = (s: unknown) => (s as { title: string } | null)?.title ?? "";
    return {
      locations: (locs.data ?? []).map((l) => ({
        scenarioId: l.scenario_id,
        scenarioTitle: title(l.scenarios),
        locationId: l.id,
        locationName: l.name,
        backgroundId: l.background_id,
      })),
      illustrations: (ills.data ?? []).map((i) => ({
        scenarioId: i.scenario_id,
        scenarioTitle: title(i.scenarios),
        illustrationId: i.illustration_id,
        trigger: i.trigger,
      })),
    };
  }

  async listAssetPacks(): Promise<AssetPack[]> {
    const { data, error } = await this.db
      .from("asset_packs")
      .select(PACK_COLS)
      .eq("owner_id", this.userId)
      .order("updated_at", { ascending: false });
    if (error) fail("Load packs", error);
    return (data ?? []).map(toPack);
  }

  async getAssetPack(id: string): Promise<AssetPack | null> {
    const { data, error } = await this.db.from("asset_packs").select(PACK_COLS).eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (error) fail("Load pack", error);
    return data ? toPack(data) : null;
  }

  async saveAssetPack(id: string | null, input: AssetPackInput): Promise<string> {
    const p = assetPackInputSchema.parse(input);
    const { data, error } = await this.db.rpc("save_asset_pack", { p_id: id, p });
    // 23503: an item isn't one of this user's assets (composite FK).
    if (error?.code === "23503") throw new NotFoundError("Asset");
    if (error?.code === "54000") throw new UserFacingError(error.message);
    if (error) fail("Pack", error);
    return data as string;
  }

  async deleteAssetPack(id: string) {
    const { data, error } = await this.db.from("asset_packs").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete pack", error);
    if (!data?.length) throw new NotFoundError("Pack");
  }

  async setLocationBackground(scenarioId: string, locationId: string, backgroundId: string | null) {
    const { data, error } = await this.db
      .from("scenario_locations")
      .update({ background_id: backgroundId })
      .eq("id", locationId)
      .eq("scenario_id", scenarioId)
      .select("id");
    if (error?.code === "23503") throw new NotFoundError("Background");
    if (error) fail("Assign background", error);
    if (!data?.length) throw new NotFoundError("Location");
    await this.db.from("scenarios").update({ updated_at: new Date().toISOString() }).eq("id", scenarioId);
  }

  private async touchCharacter(id: string) {
    await this.db.from("characters").update({ updated_at: new Date().toISOString() }).eq("id", id);
  }

  // ---- scenarios -----------------------------------------------------------
  async getScenario(id: string): Promise<Scenario | null> {
    const [{ data, error }, audioByLocation] = await Promise.all([
      this.db.from("scenarios").select(SCENARIO_SELECT).eq("id", id).eq("owner_id", this.userId).maybeSingle(),
      this.locationAudio(id),
    ]);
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
      locations: ((r.scenario_locations ?? []) as Record<string, unknown>[])
        .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
        .map((l) => ({
          id: l.id,
          name: l.name,
          description: l.description,
          backgroundId: l.background_id,
          isDefault: l.is_default,
          characterDisplay: parseLocationDisplay(l.character_display),
          audio: audioByLocation[l.id as string] ?? parseLocationAudio({}),
        })),
      dialogueTheme: dialogueThemeSchema.safeParse(r.dialogue_theme).success ? r.dialogue_theme : null,
      illustrationLinks: ((r.scenario_illustrations ?? []) as Record<string, unknown>[])
        .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
        .map((i) => ({
          illustrationId: i.illustration_id,
          trigger: i.trigger,
          condition: i.condition,
          characterIds: i.character_ids ?? [],
          chapter: i.chapter,
          locationId: i.location_id,
          playOnce: i.play_once,
        })),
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

  /**
   * Scene audio per location. Read separately from the scenario so a database
   * without the audio migration yet still loads scenarios (with no audio).
   */
  private async locationAudio(scenarioId: string): Promise<Record<string, ReturnType<typeof parseLocationAudio>>> {
    const { data, error } = await this.db.from("scenario_locations").select("id, audio").eq("scenario_id", scenarioId).eq("owner_id", this.userId);
    if (error) {
      console.warn("[audio] scene audio unavailable (has migration 0023 been applied?)", error.message);
      return {};
    }
    return Object.fromEntries(((data ?? []) as { id: string; audio: unknown }[]).map((l) => [l.id, parseLocationAudio(l.audio)]));
  }

  // ---- audio library -------------------------------------------------------
  /**
   * Reads audio rows. Before migration 0024 the voice columns don't exist:
   * fall back to the Phase 1 columns so the audio library keeps working.
   */
  private async audioRows(build: (cols: string) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>, what: string) {
    let res = await build(AUDIO_COLS);
    if (isMissingColumn(res.error)) res = await build(AUDIO_BASE_COLS);
    if (res.error) fail(what, res.error);
    return res.data;
  }

  async listAudioAssets(category?: StoredAudioCategory) {
    const data = await this.audioRows((cols) => {
      let q = this.db.from("audio_assets").select(cols).eq("owner_id", this.userId);
      if (category) q = q.eq("category", category);
      return q.order("updated_at", { ascending: false }).limit(2000);
    }, "List sounds");
    return ((data as unknown[]) ?? []).map(toAudioAsset);
  }

  async getAudioAsset(id: string) {
    const data = await this.audioRows((cols) => this.db.from("audio_assets").select(cols).eq("id", id).eq("owner_id", this.userId).maybeSingle(), "Load sound");
    return data ? toAudioAsset(data) : null;
  }

  async findAudioAssetByHash(contentHash: string, scope: { characterId: string | null; dialogue?: boolean }) {
    const data = await this.audioRows((cols) => {
      let q = this.db.from("audio_assets").select(cols).eq("owner_id", this.userId).eq("content_hash", contentHash);
      q = scope.dialogue ? q.eq("category", "dialogue") : q.neq("category", "dialogue");
      if (cols === AUDIO_COLS) q = scope.characterId ? q.eq("character_id", scope.characterId) : q.is("character_id", null);
      return q.limit(1).maybeSingle();
    }, "Load sound");
    return data ? toAudioAsset(data) : null;
  }

  async addAudioAsset(file: StoredAudioFile, meta: AudioMeta) {
    const m = audioMetaSchema.parse(meta);
    const voice = m.category === "voice" ? { character_id: m.characterId, voice_emotion: m.emotion } : {};
    const { data, error } = await this.db
      .from("audio_assets")
      .insert({ owner_id: this.userId, ...audioFileRow(file), name: m.name, category: m.category, tags: m.tags, ...voice })
      .select(m.category === "voice" ? AUDIO_COLS : AUDIO_BASE_COLS)
      .single();
    if (error?.code === "23503") throw new NotFoundError("Character");
    if (isMissingColumn(error) || error?.code === "23514") {
      if (m.category === "voice") throw new UserFacingError("Character voices need a database update (migration 0024) before clips can be added.");
      if (m.category === "dialogue") throw new UserFacingError("Dialogue audio needs a database update (migration 0026) before recordings can be attached.");
    }
    if (error || !data) fail("Add sound", error);
    return toAudioAsset(data);
  }

  async updateAudioAsset(id: string, patch: AudioMetaPatch) {
    const m = audioMetaPatchSchema.parse(patch);
    const current = await this.getAudioAsset(id);
    if (!current) throw new NotFoundError("Sound");
    const isVoice = current.category === "voice";
    const row = { name: m.name, tags: m.tags, category: isVoice ? undefined : m.category, voice_emotion: isVoice ? m.emotion : undefined };
    const update = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined && v !== null));
    const { data, error } = await this.db.from("audio_assets").update(update).eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Update sound", error);
    if (!data?.length) throw new NotFoundError("Sound");
  }

  async dialogueAudioInUse() {
    const { data, error } = await this.db.rpc("dialogue_audio_in_use");
    if (error) fail("List dialogue audio in use", error);
    return ((data as unknown[]) ?? []).map((r) => (typeof r === "string" ? r : String((r as { dialogue_audio_in_use?: unknown }).dialogue_audio_in_use ?? ""))).filter(Boolean);
  }

  async listVoiceClips(characterIds?: string[]) {
    if (characterIds && !characterIds.length) return [];
    let q = this.db.from("audio_assets").select(AUDIO_COLS).eq("owner_id", this.userId).eq("category", "voice");
    if (characterIds) q = q.in("character_id", characterIds);
    const { data, error } = await q.order("created_at").limit(5000);
    if (isMissingColumn(error) || error?.code === "22P02") return [];
    if (error) fail("List voice clips", error);
    return ((data as unknown[]) ?? []).map(toAudioAsset);
  }

  async replaceAudioAssetFile(id: string, file: StoredAudioFile) {
    const prev = await this.getAudioAsset(id);
    if (!prev) throw new NotFoundError("Sound");
    const { error } = await this.db.from("audio_assets").update(audioFileRow(file)).eq("id", id).eq("owner_id", this.userId);
    if (error) fail("Replace sound", error);
    return { storagePath: prev.storagePath, contentType: prev.contentType, byteSize: prev.byteSize, durationMs: prev.durationMs, contentHash: prev.contentHash };
  }

  async deleteAudioAsset(id: string) {
    const { data, error } = await this.db.from("audio_assets").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete sound", error);
    if (!data?.length) throw new NotFoundError("Sound");
  }

  async getSceneAudio(scenarioId: string | null): Promise<SceneAudioCatalog> {
    if (!scenarioId) return { locations: {}, assets: {} };
    const [locations, assets] = await Promise.all([
      this.locationAudio(scenarioId),
      this.db.from("audio_assets").select("id, name, storage_path").eq("owner_id", this.userId).limit(500),
    ]);
    if (assets.error) {
      console.warn("[audio] audio library unavailable", assets.error.message);
      return { locations: {}, assets: {} };
    }
    return {
      locations,
      assets: Object.fromEntries(((assets.data ?? []) as { id: string; name: string; storage_path: string }[]).map((a) => [a.id, { id: a.id, name: a.name, storagePath: a.storage_path }])),
    };
  }

  async saveScenario(id: string | null, input: ScenarioInput) {
    const p = scenarioInputSchema.parse(input);
    const { data, error } = await this.db.rpc("save_scenario", { p_id: id, p });
    if (error?.code === "23503") throw new NotFoundError("Character, background or illustration");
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

  // ---- story scripts ---------------------------------------------------------
  async listScripts({ limit = 50 } = {}): Promise<ScriptSummary[]> {
    const { data, error } = await this.db
      .from("story_scripts")
      .select("id, title, description, scenario_id, scene_count, block_count, position, thumbnail_path, updated_at, last_played_at, scenarios(title)")
      .eq("owner_id", this.userId)
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) fail("List stories", error);
    return (data ?? []).map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      scenarioId: s.scenario_id,
      scenarioTitle: (s.scenarios as unknown as { title: string } | null)?.title ?? null,
      sceneCount: s.scene_count,
      blockCount: s.block_count,
      position: parsePosition(s.position),
      thumbnailPath: s.thumbnail_path,
      updatedAt: s.updated_at,
      lastPlayedAt: s.last_played_at,
    }));
  }

  async getScript(id: string): Promise<StoredScript | null> {
    const { data, error } = await this.db
      .from("story_scripts")
      .select("id, scenario_id, title, description, player_name, format_version, content, revision, editor_id, position, thumbnail_path, created_at, updated_at, last_played_at")
      .eq("id", id)
      .eq("owner_id", this.userId)
      .maybeSingle();
    if (error) fail("Story", error);
    if (!data) return null;
    return {
      id: data.id,
      scenarioId: data.scenario_id,
      title: data.title,
      description: data.description,
      playerName: data.player_name,
      formatVersion: data.format_version,
      content: data.content,
      revision: data.revision,
      editorId: data.editor_id,
      position: data.position,
      thumbnailPath: data.thumbnail_path,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      lastPlayedAt: data.last_played_at,
    };
  }

  async createScript(scenarioId: string | null, input: ScriptInput) {
    const { count, error: countError } = await this.base("story_scripts");
    if (countError) fail("Create story", countError);
    if ((count ?? 0) >= MAX_SCRIPTS) throw new UserFacingError(`You can have up to ${MAX_SCRIPTS} stories.`);
    const { data, error } = await this.db
      .from("story_scripts")
      .insert({ owner_id: this.userId, scenario_id: scenarioId, ...scriptRow(input) })
      .select("id")
      .single();
    if (error?.code === "23503") throw new NotFoundError("Scenario");
    if (error) fail("Create story", error);
    return data!.id as string;
  }

  async saveScript(id: string, expectedRevision: number, editorId: string, input: ScriptInput): Promise<SaveScriptResult> {
    const updatedAt = new Date().toISOString();
    const { data, error } = await this.db
      .from("story_scripts")
      .update({ ...scriptRow(input), revision: expectedRevision + 1, editor_id: editorId, updated_at: updatedAt })
      .eq("id", id)
      .eq("owner_id", this.userId)
      .eq("revision", expectedRevision)
      .select("revision");
    if (error) fail("Save story", error);
    if (data?.length) return { ok: true, revision: expectedRevision + 1, updatedAt };
    const { data: cur, error: e } = await this.db.from("story_scripts").select("revision, editor_id").eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (e) fail("Save story", e);
    if (!cur) throw new NotFoundError("Story");
    return { ok: false, revision: cur.revision, sameEditor: cur.editor_id === editorId };
  }

  async saveScriptPosition(id: string, position: ScriptPosition | null) {
    const { data, error } = await this.db
      .from("story_scripts")
      .update({ position, last_played_at: new Date().toISOString() })
      .eq("id", id)
      .eq("owner_id", this.userId)
      .select("id");
    if (error) fail("Save place", error);
    if (!data?.length) throw new NotFoundError("Story");
  }

  async setScriptThumbnail(id: string, path: string | null) {
    const { data: prev, error: e } = await this.db.from("story_scripts").select("thumbnail_path").eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (e) fail("Save thumbnail", e);
    if (!prev) throw new NotFoundError("Story");
    const { data, error } = await this.db
      .from("story_scripts")
      .update({ thumbnail_path: path, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("owner_id", this.userId)
      .select("id");
    if (error) fail("Save thumbnail", error);
    if (!data?.length) throw new NotFoundError("Story");
    return prev.thumbnail_path as string | null;
  }

  async deleteScript(id: string) {
    const { data, error } = await this.db.from("story_scripts").delete().eq("id", id).eq("owner_id", this.userId).select("thumbnail_path");
    if (error) fail("Delete story", error);
    if (!data?.length) throw new NotFoundError("Story");
    return data[0].thumbnail_path as string | null;
  }

  async listSessions({ limit = 50 } = {}): Promise<StorySessionSummary[]> {
    const { data, error } = await this.db
      .from("story_sessions")
      .select("id, title, status, message_count, last_played_at, scenario_id, ending, scenarios(title), chapters!story_sessions_current_chapter_id_fkey(index)")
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
      scenarioId: s.scenario_id,
      ending: s.ending ? { title: (s.ending as { title: string }).title, kind: (s.ending as { kind: EndingKind }).kind } : null,
      messageCount: s.message_count,
      lastPlayedAt: s.last_played_at,
    }));
  }

  async getStory(id: string, { messageLimit = 80 } = {}): Promise<StoryState | null> {
    const { data: s, error } = await this.db
      .from("story_sessions")
      .select("id, scenario_id, title, status, turn, current_location_id, running_summary, stage, shown_illustration_ids, pending_choices, scenario_snapshot, created_at, last_played_at, parent_session_id, ending")
      .eq("id", id)
      .eq("owner_id", this.userId)
      .maybeSingle();
    if (error) fail("Load story", error);
    if (!s) return null;
    const [msgs, chars, rels, flags, cons, cmem, smem, events, chaps, npc, saves] = await Promise.all([
      this.db.from("dialogue_messages").select("seq, turn, kind, speaker_character_id, speaker_name, content, expression, meta").eq("session_id", id).order("seq", { ascending: false }).limit(messageLimit),
      this.db.from("character_states").select("character_id, is_present, emotional_state, current_outfit, current_goals, whereabouts").eq("session_id", id),
      this.db.from("relationship_states").select("subject_character_id, label, friendship, affection, trust, romance, respect, rivalry, hostility, jealousy").eq("session_id", id).is("target_character_id", null),
      this.db.from("story_flags").select("key, value").eq("session_id", id),
      this.db.from("pending_consequences").select("id, description, trigger_condition, earliest_scene_index, status").eq("session_id", id).eq("status", "pending").order("created_at"),
      this.db.from("character_memories").select("id, character_id, memory_type, content, importance, epistemic_status, about_protagonist, keywords, scene_index").eq("session_id", id).eq("is_active", true).order("importance", { ascending: false }).order("created_at", { ascending: false }).limit(300),
      this.db.from("story_memories").select("id, kind, content, importance, keywords, turn").eq("session_id", id).eq("is_active", true).order("created_at", { ascending: false }).limit(100),
      this.db.from("story_events").select("id, title, description, importance, turn, event_knowledge(character_id, how, believed_version, created_at)").eq("session_id", id).order("created_at", { ascending: false }).limit(20),
      this.db.from("chapters").select("index, title, summary, status, started_turn").eq("session_id", id).order("index"),
      this.db
        .from("relationship_states")
        .select("subject_character_id, target_character_id, label, friendship, affection, trust, romance, respect, rivalry, hostility, jealousy")
        .eq("session_id", id)
        .not("subject_character_id", "is", null)
        .not("target_character_id", "is", null),
      this.db.from("story_saves").select("id, name, turn, preview, created_at").eq("session_id", id).order("created_at", { ascending: false }),
    ]);
    for (const r of [msgs, chars, rels, flags, cons, cmem, smem, events, chaps, npc, saves]) if (r.error) fail("Load story", r.error);
    const snapshot = s.scenario_snapshot as StorySnapshot;
    return {
      session: {
        id: s.id,
        scenarioId: s.scenario_id,
        title: s.title,
        status: s.status,
        turn: s.turn,
        locationId: s.current_location_id,
        runningSummary: s.running_summary,
        stage: s.stage,
        shownIllustrationIds: s.shown_illustration_ids ?? [],
        pendingChoices: Array.isArray(s.pending_choices) ? s.pending_choices : [],
        createdAt: s.created_at,
        lastPlayedAt: s.last_played_at,
        parentId: s.parent_session_id,
        ending: s.ending ?? null,
      },
      snapshot,
      saves: (saves.data ?? []).map((x) => ({ id: x.id, name: x.name, turn: x.turn, preview: x.preview, createdAt: x.created_at })),
      npcRelationships: (npc.data ?? []).map(({ subject_character_id, target_character_id, ...v }) => ({ ...v, fromId: subject_character_id!, toId: target_character_id! })),
      chapters: (chaps.data ?? []).map((c) => ({ index: c.index, title: c.title, summary: c.summary, status: c.status, startedTurn: c.started_turn })),
      messages: (msgs.data ?? []).reverse().map((m) => ({
        seq: Number(m.seq),
        turn: m.turn,
        kind: m.kind,
        speakerId: m.speaker_character_id,
        speakerName: m.speaker_name,
        content: m.content,
        expression: m.expression,
        voiceClipId: typeof (m.meta as { voiceClipId?: unknown } | null)?.voiceClipId === "string" ? ((m.meta as { voiceClipId: string }).voiceClipId) : null,
      })),
      characters: (chars.data ?? []).map((c) => ({
        characterId: c.character_id,
        isPresent: c.is_present,
        mood: (c.emotional_state as { mood?: string } | null)?.mood ?? "",
        outfit: c.current_outfit,
        goal: Array.isArray(c.current_goals) && typeof c.current_goals[0] === "string" ? c.current_goals[0] : "",
        whereabouts: c.whereabouts ?? "",
      })),
      relationships: (rels.data ?? []).map((r) => ({
        characterId: r.subject_character_id!,
        label: r.label,
        friendship: r.friendship,
        affection: r.affection,
        trust: r.trust,
        romance: r.romance,
        respect: r.respect,
        rivalry: r.rivalry,
        hostility: r.hostility,
        jealousy: r.jealousy,
      })),
      flags: Object.fromEntries((flags.data ?? []).map((f) => [f.key, typeof f.value === "string" ? f.value : JSON.stringify(f.value)])),
      consequences: (cons.data ?? []).map((c) => ({
        id: c.id,
        description: c.description,
        triggerCondition: c.trigger_condition,
        earliestTurn: c.earliest_scene_index ?? 0,
        status: c.status,
      })),
      memories: [
        ...(cmem.data ?? []).map((m) => ({
          id: m.id,
          characterId: m.character_id,
          type: m.memory_type,
          content: m.content,
          importance: m.importance,
          epistemic: m.epistemic_status,
          aboutProtagonist: m.about_protagonist,
          keywords: m.keywords ?? [],
          turn: m.scene_index ?? 0,
        })),
        ...(smem.data ?? []).map((m) => ({
          id: m.id,
          characterId: null,
          type: m.kind,
          content: m.content,
          importance: m.importance,
          epistemic: "witnessed" as const,
          aboutProtagonist: m.kind === "decision",
          keywords: m.keywords ?? [],
          turn: m.turn ?? 0,
        })),
      ],
      events: (events.data ?? []).map((e) => ({
        id: e.id,
        title: e.title,
        description: e.description,
        importance: e.importance,
        turn: e.turn,
        witnessIds: ((e.event_knowledge as { character_id: string; how: string }[] | null) ?? []).filter((k) => k.how === "witnessed").map((k) => k.character_id),
        knowledge: ((e.event_knowledge as { character_id: string; how: KnowledgeHow; believed_version: string | null }[] | null) ?? []).map((k) => ({
          characterId: k.character_id,
          how: k.how,
          believedVersion: k.believed_version,
        })),
      })),
    };
  }

  async deleteStory(id: string) {
    const { data, error } = await this.db.from("story_sessions").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete story", error);
    if (!data?.length) throw new NotFoundError("Story");
  }

  async getTurnStages(storyId: string): Promise<TurnStage[]> {
    const out: TurnStage[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.db
        .from("story_turn_states")
        .select("turn, stage:state->session->stage, location:state->session->>current_location_id, created_at")
        .eq("session_id", storyId)
        .eq("owner_id", this.userId)
        .order("turn")
        .range(from, from + 999);
      if (error) fail("Turn stages", error);
      const rows = (data ?? []) as unknown as { turn: number; stage: VisualInstruction | null; location: string | null; created_at: string }[];
      out.push(...rows.map((r) => ({ turn: r.turn, stage: r.stage ?? null, locationId: r.location ?? null, recordedAt: r.created_at })));
      if (rows.length < 1000) return out;
    }
  }

  async listRecordings(): Promise<RecordingSummary[]> {
    const { data, error } = await this.db
      .from("story_recordings")
      .select(RECORDING_COLS)
      .eq("owner_id", this.userId)
      .order("completed_at", { ascending: false, nullsFirst: false })
      .order("started_at", { ascending: false });
    if (error) fail("Recordings", error);
    return ((data ?? []) as unknown as RecordingRow[]).map(toRecordingSummary);
  }

  async getRecording(id: string): Promise<StoredRecording | null> {
    const { data, error } = await this.db.from("story_recordings").select(RECORDING_COLS).eq("id", id).eq("owner_id", this.userId).maybeSingle();
    if (error) fail("Recording", error);
    if (!data) return null;
    const frames: StoredRecording["frames"] = [];
    for (let from = 0; ; from += 500) {
      const { data: rows, error: e } = await this.db
        .from("story_recording_frames")
        .select("turn, frame")
        .eq("recording_id", id)
        .eq("owner_id", this.userId)
        .order("turn")
        .range(from, from + 499);
      if (e) fail("Recording frames", e);
      frames.push(...((rows ?? []) as { turn: number; frame: unknown }[]));
      if ((rows ?? []).length < 500) break;
    }
    return { ...toRecordingSummary(data as unknown as RecordingRow), frames };
  }

  async findLiveRecording(sessionId: string) {
    const { data, error } = await this.db
      .from("story_recordings")
      .select("id, status")
      .eq("session_id", sessionId)
      .eq("kind", "live")
      .eq("owner_id", this.userId)
      .maybeSingle();
    if (error) fail("Recording", error);
    if (!data) return null;
    const turns: number[] = [];
    for (let from = 0; ; from += 1000) {
      const { data: rows, error: e } = await this.db.from("story_recording_frames").select("turn").eq("recording_id", data.id).order("turn").range(from, from + 999);
      if (e) fail("Recording frames", e);
      turns.push(...(rows ?? []).map((r) => r.turn as number));
      if ((rows ?? []).length < 1000) break;
    }
    return { id: data.id as string, status: data.status as StoredRecording["status"], turns };
  }

  async putRecordingFrames(id: string, frames: { turn: number; frame: unknown }[]) {
    // Chunked so a long backfill stays under request size limits.
    for (let i = 0; i < frames.length; i += 100) {
      const { error } = await this.db
        .from("story_recording_frames")
        .upsert(frames.slice(i, i + 100).map((f) => ({ recording_id: id, owner_id: this.userId, turn: f.turn, frame: f.frame })), { onConflict: "recording_id,turn" });
      if (error) fail("Save recording", error);
    }
  }

  async saveReplayPosition(id: string, position: unknown | null) {
    const { data, error } = await this.db.from("story_recordings").update({ replay_position: position }).eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Save replay position", error);
    if (!data?.length) throw new NotFoundError("Recording");
  }

  async deleteRecording(id: string) {
    const { data, error } = await this.db.from("story_recordings").delete().eq("id", id).eq("owner_id", this.userId).select("id");
    if (error) fail("Delete recording", error);
    if (!data?.length) throw new NotFoundError("Recording");
  }

  async counts() {
    const count = async (table: string, extra?: (q: ReturnType<typeof this.base>) => unknown) => {
      let q = this.base(table);
      if (extra) q = extra(q) as typeof q;
      const { count, error } = await q;
      if (error) fail(`Count ${table}`, error);
      return count ?? 0;
    };
    const [characters, scenarios, stories, scripts] = await Promise.all([
      count("characters", (q) => q.eq("is_archived", false)),
      count("scenarios", (q) => q.neq("status", "archived")),
      count("story_sessions"),
      // Never lets the home page fail over a count (e.g. before the story_scripts migration is applied).
      count("story_scripts").catch((err) => (console.error("[counts]", err), 0)),
    ]);
    return { characters, scenarios, stories: stories + scripts };
  }

  private base(table: string) {
    return this.db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("owner_id", this.userId);
  }
}

function scriptRow(input: ScriptInput) {
  const d = scriptInputSchema.parse(input);
  return {
    title: d.title,
    description: d.description,
    player_name: d.playerName,
    format_version: SCRIPT_FORMAT_VERSION,
    content: d.content,
    scene_count: d.content.scenes.length,
    block_count: countBlocks(d.content),
  };
}

const RECORDING_COLS =
  "id, session_id, scenario_id, kind, status, format_version, title, header, ending, turn_count, duration_seconds, replay_position, started_at, completed_at";
type RecordingRow = {
  id: string;
  session_id: string | null;
  scenario_id: string | null;
  kind: StoredRecording["kind"];
  status: StoredRecording["status"];
  format_version: number;
  title: string;
  header: unknown;
  ending: unknown;
  turn_count: number;
  duration_seconds: number | null;
  replay_position: unknown;
  started_at: string;
  completed_at: string | null;
};
function toRecordingSummary(r: RecordingRow): RecordingSummary {
  return {
    id: r.id,
    sessionId: r.session_id,
    scenarioId: r.scenario_id,
    kind: r.kind,
    status: r.status,
    formatVersion: r.format_version,
    title: r.title,
    header: r.header,
    ending: r.ending,
    turnCount: r.turn_count,
    durationSeconds: r.duration_seconds,
    position: r.replay_position,
    startedAt: r.started_at,
    completedAt: r.completed_at,
  };
}

function imagePatch(m: Partial<ImageMeta>) {
  const patch: Record<string, unknown> = {};
  if (m.category !== undefined) patch.category = m.category;
  if (m.label !== undefined) patch.label = m.label;
  if (m.description !== undefined) patch.description = m.description;
  if (m.extractedDescription !== undefined) patch.extracted_description = m.extractedDescription;
  if (m.expression !== undefined) patch.expression = m.expression;
  if (m.pose !== undefined) patch.pose = m.pose;
  if (m.outfit !== undefined) patch.outfit = m.outfit;
  if (m.tags !== undefined) patch.tags = m.tags;
  return patch;
}

function libraryPatch(m: Record<string, unknown>) {
  const map: Record<string, string> = { name: "name", description: "description", category: "category", timeOfDay: "time_of_day", tags: "tags", characterIds: "character_ids" };
  return Object.fromEntries(Object.entries(m).filter(([k, v]) => v !== undefined && map[k]).map(([k, v]) => [map[k], v]));
}
