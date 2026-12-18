import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { env } from "@/lib/config/env";
import { UserFacingError } from "@/lib/utils/errors";
import { parseCharacterDisplay, parseLocationDisplay, type StageDisplay } from "@/lib/visuals/display";
import { NotFoundError, type AssetUsage, type DataRepository, type TurnStage } from "./repository";
import { RECORDING_FORMAT_VERSION, type NewRecording, type RecordingPatch, type StoredRecording } from "@/lib/replay/format";
import { applyDeltaToState } from "@/lib/story/delta";
import {
  audioMetaPatchSchema,
  audioMetaSchema,
  parseLocationAudio,
  type AudioAsset,
  type AudioMeta,
  type AudioMetaPatch,
  type StoredAudioCategory,
  type SceneAudioCatalog,
  type StoredAudioFile,
} from "@/lib/audio/schemas";
import { MAX_SAVES, rewindTo, savePreview, StoryConflictError, takeSnapshot, type StoryInit, type StoryState, type TurnDelta } from "@/lib/story/types";
import {
  assetPackInputSchema,
  MAX_PACKS,
  type AssetPack,
  type AssetPackInput,
  characterInputSchema,
  imageMetaSchema,
  libraryMetaSchema,
  scenarioInputSchema,
  type Background,
  type Character,
  type CharacterImage,
  type CharacterInput,
  type Illustration,
  type ImageMeta,
  type LibraryAsset,
  type LibraryKind,
  type LibraryMeta,
  type Scenario,
  type ScenarioInput,
  type StoredImageFile,
} from "./schemas";
import {
  defaultSettings,
  userSettingsSchema,
  type CharacterSummary,
  type Profile,
  type ProfileUpdate,
  type ScenarioSummary,
  type StorySessionSummary,
} from "./types";

/**
 * DEMO MODE ONLY. A tiny per-user JSON document store so the whole app can be
 * exercised without Supabase. Not for production: no concurrency across
 * server instances, and on serverless hosts the data lives in /tmp.
 */
/** Sounds saved before voice clips existed have no character or emotion. */
const normAudio = (a: AudioAsset): AudioAsset => ({ ...a, characterId: a.characterId ?? null, emotion: a.emotion ?? null });

export type DemoDocument = {
  version: 5;
  profile: Profile;
  characters: Character[];
  scenarios: Scenario[];
  backgrounds: Background[];
  illustrations: Illustration[];
  stories: StoryState[];
  packs: AssetPack[];
  /** Playthrough recordings (added without a version bump: missing = none). */
  recordings?: StoredRecording[];
  /** Audio library (added without a version bump: missing = none). */
  audio?: AudioAsset[];
};

export function demoDataDir() {
  const configured = env().DEMO_DATA_DIR;
  if (configured) return configured;
  // Serverless file systems are read-only except /tmp.
  if (process.env.VERCEL) return "/tmp/animeverse-demo";
  return path.join(process.cwd(), ".demo-data");
}

const UID_RE = /^[a-zA-Z0-9-]{8,64}$/;
const locks = new Map<string, Promise<unknown>>();

/** Serialise writes per user so concurrent requests don't clobber the file. */
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => undefined));
  return next;
}

const now = () => new Date().toISOString();

export class DemoRepository implements DataRepository {
  readonly kind = "demo" as const;
  private readonly file: string;

  constructor(
    private readonly userId: string,
    private readonly initialName = "Traveler",
    dir = demoDataDir(),
  ) {
    if (!UID_RE.test(userId)) throw new Error("Invalid demo user id");
    this.file = path.join(dir, "users", `${userId}.json`);
  }

  private fresh(): DemoDocument {
    return {
      version: 5,
      profile: {
        id: this.userId,
        displayName: this.initialName,
        avatarPath: null,
        settings: defaultSettings,
        createdAt: now(),
      },
      characters: [],
      scenarios: [],
      backgrounds: [],
      illustrations: [],
      stories: [],
      packs: [],
    };
  }

  async read(): Promise<DemoDocument> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return this.fresh();
      throw err;
    }
    const doc = JSON.parse(raw) as Omit<DemoDocument, "version"> & { version: 1 | 2 | 3 | 4 | 5; sessions?: unknown };
    if (doc.version === 1) {
      // v1 had summaries only and no way to create content yet.
      Object.assign(doc, { version: 2, characters: [], scenarios: [] });
    }
    if (doc.version === 2) {
      // v3 adds the asset libraries, richer image metadata and scenario visuals.
      for (const c of doc.characters) {
        c.images = c.images.map((i) => ({ ...emptyFile(i.storagePath), ...imageMetaSchema.parse(i), ...i }));
      }
      for (const s of doc.scenarios) Object.assign(s, { locations: s.locations ?? [], illustrationLinks: s.illustrationLinks ?? [] });
      Object.assign(doc, { version: 3, backgrounds: [], illustrations: [] });
    }
    if (doc.version === 3) {
      // v4 stores full playable stories (v3 only had empty session summaries).
      delete doc.sessions;
      Object.assign(doc, { version: 4, stories: [] });
    }
    if (doc.version === 4) {
      // v5 adds asset packs.
      Object.assign(doc, { version: 5, packs: [] });
    }
    // Stories saved before chapters existed are in chapter 1.
    for (const st of (doc as DemoDocument).stories ?? []) {
      st.chapters ??= [{ index: 1, title: "", summary: "", status: "active", startedTurn: 1 }];
      st.npcRelationships ??= [];
      for (const e of st.events) e.knowledge ??= e.witnessIds.map((c) => ({ characterId: c, how: "witnessed" as const, believedVersion: null }));
    }
    doc.profile.settings = userSettingsSchema.parse(doc.profile.settings ?? {});
    return doc as DemoDocument;
  }

  async mutate<T = void>(fn: (doc: DemoDocument) => T): Promise<T> {
    return withLock(this.file, async () => {
      const doc = await this.read();
      const result = fn(doc);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(doc, null, 2));
      await fs.rename(tmp, this.file);
      return result;
    });
  }

  // ---- profile -------------------------------------------------------------
  async getProfile() {
    return (await this.read()).profile;
  }

  async updateProfile(update: ProfileUpdate) {
    return this.mutate((d) => {
      if (update.displayName) d.profile.displayName = update.displayName;
      if (update.settings) {
        d.profile.settings = userSettingsSchema.parse({ ...d.profile.settings, ...update.settings });
      }
      return d.profile;
    });
  }

  // ---- characters ----------------------------------------------------------
  async listCharacters({ limit = 50 } = {}): Promise<CharacterSummary[]> {
    const doc = await this.read();
    return [...doc.characters]
      .sort(byUpdatedDesc)
      .slice(0, limit)
      .map((c) => ({
        id: c.id,
        name: c.name,
        tagline: c.tagline,
        occupation: c.occupation,
        tags: c.tags,
        folder: c.folder,
        imageCount: c.images.length,
        primaryImagePath: thumbOf(c.images.find((i) => i.isPrimary)),
        updatedAt: c.updatedAt,
      }));
  }

  async getCharacter(id: string) {
    const doc = await this.read();
    const c = doc.characters.find((x) => x.id === id);
    // Characters saved before display settings existed get the defaults.
    return c ? { ...c, display: parseCharacterDisplay(c.display) } : null;
  }

  async getStageDisplay(scenarioId: string | null, characterIds: string[]): Promise<StageDisplay> {
    const doc = await this.read();
    const s = scenarioId ? doc.scenarios.find((x) => x.id === scenarioId) : undefined;
    const ids = new Set(characterIds);
    return {
      theme: s?.dialogueTheme ?? null,
      characters: Object.fromEntries(doc.characters.filter((c) => ids.has(c.id)).map((c) => [c.id, parseCharacterDisplay(c.display)])),
      locations: Object.fromEntries((s?.locations ?? []).map((l) => [l.id, parseLocationDisplay(l.characterDisplay)])),
    };
  }

  async saveCharacter(id: string | null, input: CharacterInput) {
    const data = characterInputSchema.parse(input);
    return this.mutate((d) => {
      if (!id) {
        const c: Character = { ...data, id: crypto.randomUUID(), images: [], createdAt: now(), updatedAt: now() };
        d.characters.push(c);
        return c.id;
      }
      const c = d.characters.find((x) => x.id === id);
      if (!c) throw new NotFoundError("Character");
      Object.assign(c, data, { updatedAt: now() });
      return id;
    });
  }

  async duplicateCharacter(id: string) {
    return this.mutate((d) => {
      const src = d.characters.find((x) => x.id === id);
      if (!src) throw new NotFoundError("Character");
      const copy: Character = {
        ...structuredClone(src),
        id: crypto.randomUUID(),
        name: `${src.name} (copy)`.slice(0, 80),
        images: [],
        createdAt: now(),
        updatedAt: now(),
      };
      d.characters.push(copy);
      return copy.id;
    });
  }

  async deleteCharacter(id: string) {
    await this.mutate((d) => {
      const before = d.characters.length;
      d.characters = d.characters.filter((c) => c.id !== id);
      if (d.characters.length === before) throw new NotFoundError("Character");
      // Same as ON DELETE CASCADE on scenario_characters / relationships.
      for (const ill of d.illustrations) ill.characterIds = ill.characterIds.filter((c) => c !== id);
      dropFromPacks(d, "character", id);
      // ON DELETE CASCADE: the character's voice clips (the service removes their files).
      if (d.audio) d.audio = d.audio.filter((a) => a.characterId !== id);
      for (const s of d.scenarios) {
        s.cast = s.cast.filter((m) => m.characterId !== id);
        for (const l of s.illustrationLinks) l.characterIds = l.characterIds.filter((c) => c !== id);
        s.npcRelationships = s.npcRelationships.filter((r) => r.fromCharacterId !== id && r.toCharacterId !== id);
      }
    });
  }

  private charOrThrow(d: DemoDocument, id: string) {
    const c = d.characters.find((x) => x.id === id);
    if (!c) throw new NotFoundError("Character");
    return c;
  }

  async listAllCharacterImages(characterIds?: string[]) {
    const d = await this.read();
    const only = characterIds ? new Set(characterIds) : null;
    return Object.fromEntries(d.characters.filter((c) => !only || only.has(c.id)).map((c) => [c.id, c.images]));
  }

  async addCharacterImage(characterId: string, file: StoredImageFile, meta: ImageMeta) {
    const m = imageMetaSchema.parse(meta);
    return this.mutate((d) => {
      const c = this.charOrThrow(d, characterId);
      const img: CharacterImage = {
        ...m,
        ...file,
        id: crypto.randomUUID(),
        isPrimary: c.images.length === 0,
        sortOrder: c.images.length,
        createdAt: now(),
      };
      c.images.push(img);
      c.updatedAt = now();
      return img;
    });
  }

  async updateCharacterImage(characterId: string, imageId: string, meta: Partial<ImageMeta>) {
    const m = imageMetaSchema.partial().parse(meta);
    await this.mutate((d) => {
      const img = this.charOrThrow(d, characterId).images.find((i) => i.id === imageId);
      if (!img) throw new NotFoundError("Image");
      Object.assign(img, Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)));
    });
  }

  async replaceCharacterImageFile(characterId: string, imageId: string, file: StoredImageFile) {
    return this.mutate((d) => {
      const c = this.charOrThrow(d, characterId);
      const img = c.images.find((i) => i.id === imageId);
      if (!img) throw new NotFoundError("Image");
      const previous = pickFile(img);
      Object.assign(img, file);
      c.updatedAt = now();
      return previous;
    });
  }

  async moveCharacterImage(characterId: string, imageId: string, toCharacterId: string) {
    await this.mutate((d) => {
      const from = this.charOrThrow(d, characterId);
      const to = this.charOrThrow(d, toCharacterId);
      const img = from.images.find((i) => i.id === imageId);
      if (!img) throw new NotFoundError("Image");
      from.images = from.images.filter((i) => i.id !== imageId);
      if (img.isPrimary && from.images[0]) from.images[0].isPrimary = true;
      to.images.push({ ...img, isPrimary: to.images.length === 0, sortOrder: to.images.length });
      from.updatedAt = to.updatedAt = now();
    });
  }

  async setPrimaryImage(characterId: string, imageId: string) {
    await this.mutate((d) => {
      const c = this.charOrThrow(d, characterId);
      if (!c.images.some((i) => i.id === imageId)) throw new NotFoundError("Image");
      for (const i of c.images) i.isPrimary = i.id === imageId;
      c.updatedAt = now();
    });
  }

  async deleteCharacterImage(characterId: string, imageId: string) {
    await this.mutate((d) => {
      const c = this.charOrThrow(d, characterId);
      const img = c.images.find((i) => i.id === imageId);
      if (!img) throw new NotFoundError("Image");
      c.images = c.images.filter((i) => i.id !== imageId);
      if (img.isPrimary && c.images[0]) c.images[0].isPrimary = true;
      c.updatedAt = now();
    });
  }

  // ---- background & illustration libraries ---------------------------------
  private lib(d: DemoDocument, kind: LibraryKind): (Background | Illustration)[] {
    return kind === "background" ? d.backgrounds : d.illustrations;
  }

  async listLibraryAssets<K extends LibraryKind>(kind: K) {
    const d = await this.read();
    return [...this.lib(d, kind)].sort(byUpdatedDesc) as LibraryAsset<K>[];
  }

  async getLibraryAsset<K extends LibraryKind>(kind: K, id: string) {
    const d = await this.read();
    return (this.lib(d, kind).find((a) => a.id === id) ?? null) as LibraryAsset<K> | null;
  }

  async addLibraryAsset<K extends LibraryKind>(kind: K, file: StoredImageFile, meta: LibraryMeta<K>) {
    const m = libraryMetaSchema[kind].parse(meta);
    return this.mutate((d) => {
      if (kind === "illustration") this.assertCharacters(d, (m as LibraryMeta<"illustration">).characterIds);
      const asset = { ...m, ...file, id: crypto.randomUUID(), createdAt: now(), updatedAt: now() };
      (this.lib(d, kind) as unknown[]).push(asset);
      return asset as unknown as LibraryAsset<K>;
    });
  }

  async updateLibraryAsset<K extends LibraryKind>(kind: K, id: string, meta: Partial<LibraryMeta<K>>) {
    const m = (libraryMetaSchema[kind] as typeof libraryMetaSchema.background).partial().parse(meta) as Record<string, unknown>;
    await this.mutate((d) => {
      const asset = this.lib(d, kind).find((a) => a.id === id);
      if (!asset) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
      if (kind === "illustration" && Array.isArray(m.characterIds)) this.assertCharacters(d, m.characterIds as string[]);
      Object.assign(asset, Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)), { updatedAt: now() });
    });
  }

  async replaceLibraryAssetFile(kind: LibraryKind, id: string, file: StoredImageFile) {
    return this.mutate((d) => {
      const asset = this.lib(d, kind).find((a) => a.id === id);
      if (!asset) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
      const previous = pickFile(asset);
      Object.assign(asset, file, { updatedAt: now() });
      return previous;
    });
  }

  async deleteLibraryAsset(kind: LibraryKind, id: string) {
    await this.mutate((d) => {
      const list = this.lib(d, kind);
      if (!list.some((a) => a.id === id)) throw new NotFoundError(kind === "background" ? "Background" : "Illustration");
      dropFromPacks(d, kind, id);
      if (kind === "background") {
        d.backgrounds = d.backgrounds.filter((a) => a.id !== id);
        // ON DELETE SET NULL
        for (const s of d.scenarios) for (const l of s.locations) if (l.backgroundId === id) l.backgroundId = null;
      } else {
        d.illustrations = d.illustrations.filter((a) => a.id !== id);
        // ON DELETE CASCADE
        for (const s of d.scenarios) s.illustrationLinks = s.illustrationLinks.filter((l) => l.illustrationId !== id);
      }
    });
  }

  // ---- audio library -------------------------------------------------------
  async listAudioAssets(category?: StoredAudioCategory) {
    const d = await this.read();
    return (d.audio ?? []).map(normAudio).filter((a) => !category || a.category === category).sort(byUpdatedDesc);
  }

  async getAudioAsset(id: string) {
    const d = await this.read();
    const a = d.audio?.find((x) => x.id === id);
    return a ? normAudio(a) : null;
  }

  async findAudioAssetByHash(contentHash: string, scope: { characterId: string | null }) {
    const d = await this.read();
    const a = (d.audio ?? []).map(normAudio).find((x) => x.contentHash === contentHash && x.characterId === scope.characterId);
    return a ?? null;
  }

  async addAudioAsset(file: StoredAudioFile, meta: AudioMeta) {
    const m = audioMetaSchema.parse(meta);
    return this.mutate((d) => {
      // Same as the composite foreign key: only your own, existing character.
      if (m.characterId && !d.characters.some((c) => c.id === m.characterId)) throw new NotFoundError("Character");
      const asset: AudioAsset = { ...m, ...file, id: crypto.randomUUID(), createdAt: now(), updatedAt: now() };
      (d.audio ??= []).push(asset);
      return asset;
    });
  }

  async updateAudioAsset(id: string, patch: AudioMetaPatch) {
    const m = audioMetaPatchSchema.parse(patch);
    await this.mutate((d) => {
      const a = d.audio?.find((x) => x.id === id);
      if (!a) throw new NotFoundError("Sound");
      const isVoice = a.category === "voice";
      // A voice clip stays a voice clip (emotion can change); library sounds have no emotion.
      const clean = { name: m.name, tags: m.tags, category: isVoice ? undefined : m.category, emotion: isVoice && m.emotion ? m.emotion : undefined };
      Object.assign(a, Object.fromEntries(Object.entries(clean).filter(([, v]) => v !== undefined)), { updatedAt: now() });
    });
  }

  async listVoiceClips(characterIds?: string[]) {
    const d = await this.read();
    return (d.audio ?? [])
      .map(normAudio)
      .filter((a) => a.category === "voice" && a.characterId && (!characterIds || characterIds.includes(a.characterId)))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async setMessageVoice(sessionId: string, seq: number, clipId: string | null) {
    await this.mutate((d) => {
      const s = d.stories.find((x) => x.session.id === sessionId);
      const m = s?.messages.find((x) => x.seq === seq);
      if (!m) throw new NotFoundError("Line");
      if (clipId) m.voiceClipId = clipId;
      else delete m.voiceClipId;
    });
  }

  async replaceAudioAssetFile(id: string, file: StoredAudioFile) {
    return this.mutate((d) => {
      const a = d.audio?.find((x) => x.id === id);
      if (!a) throw new NotFoundError("Sound");
      const previous: StoredAudioFile = { storagePath: a.storagePath, contentType: a.contentType, byteSize: a.byteSize, durationMs: a.durationMs, contentHash: a.contentHash };
      Object.assign(a, file, { updatedAt: now() });
      return previous;
    });
  }

  async deleteAudioAsset(id: string) {
    await this.mutate((d) => {
      if (!d.audio?.some((a) => a.id === id)) throw new NotFoundError("Sound");
      d.audio = d.audio.filter((a) => a.id !== id);
    });
  }

  async getSceneAudio(scenarioId: string | null): Promise<SceneAudioCatalog> {
    const d = await this.read();
    const s = scenarioId ? d.scenarios.find((x) => x.id === scenarioId) : undefined;
    return {
      locations: Object.fromEntries((s?.locations ?? []).map((l) => [l.id, parseLocationAudio(l.audio)])),
      assets: Object.fromEntries((d.audio ?? []).map((a) => [a.id, { id: a.id, name: a.name, storagePath: a.storagePath }])),
    };
  }

  async listAssetPacks() {
    const d = await this.read();
    return [...d.packs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getAssetPack(id: string) {
    const d = await this.read();
    return d.packs.find((p) => p.id === id) ?? null;
  }

  async saveAssetPack(id: string | null, input: AssetPackInput) {
    const data = assetPackInputSchema.parse(input);
    return this.mutate((d) => {
      // Same as the composite foreign keys: only your own, existing assets.
      const exists = { character: new Set(d.characters.map((c) => c.id)), background: new Set(d.backgrounds.map((b) => b.id)), illustration: new Set(d.illustrations.map((i) => i.id)) };
      if (data.items.some((i) => !exists[i.kind].has(i.id))) throw new NotFoundError("Asset");
      const t = now();
      if (!id) {
        if (d.packs.length >= MAX_PACKS) throw new UserFacingError(`You can have up to ${MAX_PACKS} packs.`);
        const pack: AssetPack = { ...data, id: crypto.randomUUID(), createdAt: t, updatedAt: t };
        d.packs.push(pack);
        return pack.id;
      }
      const pack = d.packs.find((p) => p.id === id);
      if (!pack) throw new NotFoundError("Pack");
      Object.assign(pack, data, { updatedAt: t });
      return id;
    });
  }

  async deleteAssetPack(id: string) {
    await this.mutate((d) => {
      const before = d.packs.length;
      d.packs = d.packs.filter((p) => p.id !== id);
      if (d.packs.length === before) throw new NotFoundError("Pack");
    });
  }

  async listAssetUsage(): Promise<AssetUsage> {
    const d = await this.read();
    return {
      locations: d.scenarios.flatMap((s) =>
        s.locations.map((l) => ({ scenarioId: s.id, scenarioTitle: s.title, locationId: l.id, locationName: l.name, backgroundId: l.backgroundId })),
      ),
      illustrations: d.scenarios.flatMap((s) =>
        s.illustrationLinks.map((l) => ({ scenarioId: s.id, scenarioTitle: s.title, illustrationId: l.illustrationId, trigger: l.trigger })),
      ),
    };
  }

  async setLocationBackground(scenarioId: string, locationId: string, backgroundId: string | null) {
    await this.mutate((d) => {
      const s = d.scenarios.find((x) => x.id === scenarioId);
      const loc = s?.locations.find((l) => l.id === locationId);
      if (!s || !loc) throw new NotFoundError("Location");
      if (backgroundId && !d.backgrounds.some((b) => b.id === backgroundId)) throw new NotFoundError("Background");
      loc.backgroundId = backgroundId;
      s.updatedAt = now();
    });
  }

  private assertCharacters(d: DemoDocument, ids: string[]) {
    const known = new Set(d.characters.map((c) => c.id));
    if (ids.some((id) => !known.has(id))) throw new NotFoundError("Character");
  }

  // ---- scenarios -----------------------------------------------------------
  async listScenarios({ limit = 50 } = {}): Promise<ScenarioSummary[]> {
    const doc = await this.read();
    return [...doc.scenarios].sort(byUpdatedDesc).slice(0, limit).map(toScenarioSummary);
  }

  async listPublicScenarios() {
    // Demo users are isolated from each other; community content needs Supabase.
    return [];
  }

  async getScenario(id: string) {
    const doc = await this.read();
    const s = doc.scenarios.find((x) => x.id === id);
    if (!s) return null;
    // Scenarios saved before display settings existed get the defaults.
    return {
      ...s,
      dialogueTheme: s.dialogueTheme ?? null,
      locations: s.locations.map((l) => ({ ...l, characterDisplay: parseLocationDisplay(l.characterDisplay), audio: parseLocationAudio(l.audio) })),
    };
  }

  async saveScenario(id: string | null, input: ScenarioInput) {
    const data = scenarioInputSchema.parse(input);
    return this.mutate((d) => {
      const known = new Set(d.characters.map((c) => c.id));
      if (data.cast.some((m) => !known.has(m.characterId))) throw new NotFoundError("Cast character");
      // Same guarantees as the composite foreign keys in Postgres.
      const bgs = new Set(d.backgrounds.map((b) => b.id));
      if (data.locations.some((l) => l.backgroundId && !bgs.has(l.backgroundId))) throw new NotFoundError("Background");
      const ills = new Set(d.illustrations.map((i) => i.id));
      if (data.illustrationLinks.some((l) => !ills.has(l.illustrationId))) throw new NotFoundError("Illustration");
      if (!id) {
        const s: Scenario = {
          ...data,
          id: crypto.randomUUID(),
          protagonistId: data.protagonist ? crypto.randomUUID() : null,
          createdAt: now(),
          updatedAt: now(),
        };
        d.scenarios.push(s);
        return s.id;
      }
      const s = d.scenarios.find((x) => x.id === id);
      if (!s) throw new NotFoundError("Scenario");
      const protagonistId = data.protagonist ? (s.protagonistId ?? crypto.randomUUID()) : null;
      Object.assign(s, data, { protagonistId, updatedAt: now() });
      return id;
    });
  }

  async duplicateScenario(id: string) {
    return this.mutate((d) => {
      const src = d.scenarios.find((x) => x.id === id);
      if (!src) throw new NotFoundError("Scenario");
      const copy: Scenario = {
        ...structuredClone(src),
        id: crypto.randomUUID(),
        title: `${src.title} (copy)`.slice(0, 120),
        status: "draft",
        protagonistId: src.protagonist ? crypto.randomUUID() : null,
        createdAt: now(),
        updatedAt: now(),
      };
      // Location ids are global (primary keys in Postgres), so copies get new ones.
      const remap = new Map(copy.locations.map((l) => [l.id, crypto.randomUUID()]));
      copy.locations = copy.locations.map((l) => ({ ...l, id: remap.get(l.id)! }));
      copy.illustrationLinks = copy.illustrationLinks.map((l) => ({ ...l, locationId: l.locationId ? (remap.get(l.locationId) ?? null) : null }));
      d.scenarios.push(copy);
      return copy.id;
    });
  }

  async deleteScenario(id: string) {
    await this.mutate((d) => {
      const before = d.scenarios.length;
      d.scenarios = d.scenarios.filter((s) => s.id !== id);
      if (d.scenarios.length === before) throw new NotFoundError("Scenario");
      // Stories keep their snapshot (ON DELETE SET NULL).
      for (const st of d.stories) if (st.session.scenarioId === id) st.session.scenarioId = null;
    });
  }

  // ---- stories -------------------------------------------------------------
  async listSessions({ limit = 50 } = {}): Promise<StorySessionSummary[]> {
    const doc = await this.read();
    return [...doc.stories]
      .sort((a, b) => b.session.lastPlayedAt.localeCompare(a.session.lastPlayedAt))
      .slice(0, limit)
      .map((s) => ({
        id: s.session.id,
        title: s.session.title,
        scenarioId: s.session.scenarioId,
        ending: s.session.ending ? { title: s.session.ending.title, kind: s.session.ending.kind } : null,
        scenarioTitle: s.snapshot.title,
        status: s.session.status,
        chapterIndex: s.chapters?.at(-1)?.index ?? 1,
        messageCount: s.messages.length,
        lastPlayedAt: s.session.lastPlayedAt,
      }));
  }

  async createStory(init: StoryInit) {
    return this.mutate((d) => {
      const id = crypto.randomUUID();
      d.stories.push({
        session: {
          id,
          scenarioId: init.snapshot.scenarioId,
          title: init.title,
          status: "active",
          turn: 0,
          locationId: init.locationId,
          runningSummary: "",
          stage: null,
          shownIllustrationIds: [],
          pendingChoices: [],
          createdAt: now(),
          lastPlayedAt: now(),
        },
        snapshot: init.snapshot,
        messages: [],
        characters: init.characters,
        relationships: init.relationships,
        flags: {},
        consequences: [],
        memories: [],
        events: [],
        chapters: [{ index: 1, title: "", summary: "", status: "active", startedTurn: 1 }],
        npcRelationships: [],
      });
      return id;
    });
  }

  async getStory(id: string, { messageLimit = 80 } = {}) {
    const d = await this.read();
    const s = d.stories.find((x) => x.session.id === id);
    if (!s) return null;
    const { turnSnapshots: _snapshots, ...rest } = s;
    void _snapshots;
    return {
      ...rest,
      messages: rest.messages.slice(-messageLimit),
      consequences: s.consequences.filter((c) => c.status === "pending"),
      memories: s.memories.filter((m) => m.supersededAtTurn === undefined),
      events: s.events.slice(0, 20),
      saves: s.saves ?? [],
    };
  }

  async applyTurn(id: string, expectedTurn: number, delta: TurnDelta) {
    await this.mutate((d) => {
      const i = d.stories.findIndex((x) => x.session.id === id);
      if (i < 0) throw new NotFoundError("Story");
      if (d.stories[i].session.turn !== expectedTurn || delta.turn !== expectedTurn + 1) throw new StoryConflictError();
      const next = applyDeltaToState(d.stories[i], delta, () => crypto.randomUUID(), now());
      next.turnSnapshots = [...(next.turnSnapshots ?? []), takeSnapshot(next)];
      d.stories[i] = next;
    });
  }

  async branchStory(id: string, title: string, atTurn?: number) {
    return this.mutate((d) => {
      const src = d.stories.find((x) => x.session.id === id);
      if (!src) throw new NotFoundError("Story");
      let copy = structuredClone(src);
      if (atTurn !== undefined && atTurn !== src.session.turn) {
        const snap = src.turnSnapshots?.find((t) => t.turn === atTurn);
        if (!snap || atTurn > src.session.turn) throw new UserFacingError("This story can't be branched from that turn.");
        copy = rewindTo(copy, snap);
        copy.turnSnapshots = copy.turnSnapshots?.filter((t) => t.turn <= atTurn);
      }
      const newId = crypto.randomUUID();
      const t = now();
      copy.session = { ...copy.session, id: newId, title: title.trim().slice(0, 200) || src.session.title, createdAt: t, lastPlayedAt: t, parentId: id };
      for (const m of copy.memories) m.id = crypto.randomUUID();
      for (const e of copy.events) e.id = crypto.randomUUID();
      for (const c of copy.consequences) c.id = crypto.randomUUID();
      copy.saves = [];
      d.stories.push(copy);
      return newId;
    });
  }

  async saveStoryPoint(id: string, name: string) {
    return this.mutate((d) => {
      const s = d.stories.find((x) => x.session.id === id);
      if (!s) throw new NotFoundError("Story");
      if (s.session.status !== "active") throw new UserFacingError("This story has ended, so there is nothing to save.");
      if (s.session.turn < 1) throw new UserFacingError("Begin the story before saving.");
      s.saves ??= [];
      if (s.saves.length >= MAX_SAVES) throw new UserFacingError(`A story can have up to ${MAX_SAVES} saves. Delete one first.`);
      const save = { id: crypto.randomUUID(), name: name.trim().slice(0, 80) || `Turn ${s.session.turn}`, turn: s.session.turn, preview: savePreview(s.messages), createdAt: now() };
      s.saves.unshift(save);
      return save.id;
    });
  }

  async deleteStorySave(storyId: string, saveId: string) {
    await this.mutate((d) => {
      const s = d.stories.find((x) => x.session.id === storyId);
      const before = s?.saves?.length ?? 0;
      if (s) s.saves = (s.saves ?? []).filter((x) => x.id !== saveId);
      if (!s || s.saves!.length === before) throw new NotFoundError("Save");
    });
  }

  async deleteStory(id: string) {
    await this.mutate((d) => {
      const before = d.stories.length;
      d.stories = d.stories.filter((s) => s.session.id !== id);
      if (d.stories.length === before) throw new NotFoundError("Story");
      // Recordings outlive their story (like ON DELETE SET NULL in SQL).
      for (const r of d.recordings ?? []) if (r.sessionId === id) r.sessionId = null;
    });
  }

  async getTurnStages(storyId: string): Promise<TurnStage[]> {
    const d = await this.read();
    const s = d.stories.find((x) => x.session.id === storyId);
    if (!s) throw new NotFoundError("Story");
    return (s.turnSnapshots ?? []).map((t) => ({ turn: t.turn, stage: t.session.stage, locationId: t.session.locationId, recordedAt: null }));
  }

  async listRecordings() {
    const d = await this.read();
    return [...(d.recordings ?? [])]
      .sort((a, b) => (b.completedAt ?? b.startedAt).localeCompare(a.completedAt ?? a.startedAt))
      .map(({ frames: _f, ...r }) => (void _f, structuredClone(r)));
  }

  async getRecording(id: string) {
    const d = await this.read();
    const r = d.recordings?.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }

  async findLiveRecording(sessionId: string) {
    const d = await this.read();
    const r = d.recordings?.find((x) => x.sessionId === sessionId && x.kind === "live");
    return r ? { id: r.id, status: r.status, turns: r.frames.map((f) => f.turn) } : null;
  }

  async createRecording(input: NewRecording) {
    return this.mutate((d) => {
      d.recordings ??= [];
      if (input.kind === "live" && input.sessionId && d.recordings.some((r) => r.sessionId === input.sessionId && r.kind === "live")) {
        throw new UserFacingError("This story is already being recorded.");
      }
      const id = crypto.randomUUID();
      d.recordings.push({ ...structuredClone(input), id, formatVersion: RECORDING_FORMAT_VERSION, position: null, frames: [] });
      return id;
    });
  }

  async putRecordingFrames(id: string, frames: { turn: number; frame: unknown }[]) {
    await this.mutate((d) => {
      const r = d.recordings?.find((x) => x.id === id);
      if (!r) throw new NotFoundError("Recording");
      for (const f of frames) {
        const i = r.frames.findIndex((x) => x.turn === f.turn);
        const row = { turn: f.turn, frame: structuredClone(f.frame) };
        if (i >= 0) r.frames[i] = row;
        else r.frames.push(row);
      }
      r.frames.sort((a, b) => a.turn - b.turn);
    });
  }

  async updateRecording(id: string, patch: RecordingPatch) {
    await this.mutate((d) => {
      const r = d.recordings?.find((x) => x.id === id);
      if (!r) throw new NotFoundError("Recording");
      Object.assign(r, structuredClone(patch));
    });
  }

  async saveReplayPosition(id: string, position: unknown | null) {
    await this.mutate((d) => {
      const r = d.recordings?.find((x) => x.id === id);
      if (!r) throw new NotFoundError("Recording");
      r.position = position === null ? null : structuredClone(position);
    });
  }

  async deleteRecording(id: string) {
    await this.mutate((d) => {
      const before = d.recordings?.length ?? 0;
      d.recordings = (d.recordings ?? []).filter((r) => r.id !== id);
      if (d.recordings.length === before) throw new NotFoundError("Recording");
    });
  }

  async counts() {
    const doc = await this.read();
    return {
      characters: doc.characters.length,
      scenarios: doc.scenarios.length,
      stories: doc.stories.length,
    };
  }
}

function thumbOf(img: StoredImageFile | undefined) {
  return img ? (img.thumbnailPath ?? img.storagePath) : null;
}

function emptyFile(storagePath: string): StoredImageFile {
  return { storagePath, thumbnailPath: null, width: null, height: null, contentType: null, byteSize: null, hasAlpha: false };
}

function pickFile(f: StoredImageFile): StoredImageFile {
  return {
    storagePath: f.storagePath,
    thumbnailPath: f.thumbnailPath,
    width: f.width,
    height: f.height,
    contentType: f.contentType,
    byteSize: f.byteSize,
    hasAlpha: f.hasAlpha,
  };
}

function toScenarioSummary(s: Scenario): ScenarioSummary {
  return {
    id: s.id,
    title: s.title,
    description: s.description,
    genres: [...s.genres, ...s.customGenres],
    status: s.status,
    characterCount: s.cast.length,
    updatedAt: s.updatedAt,
  };
}

function byUpdatedDesc(a: { updatedAt: string }, b: { updatedAt: string }) {
  return b.updatedAt.localeCompare(a.updatedAt);
}

/** ON DELETE CASCADE for asset_pack_items. */
function dropFromPacks(d: DemoDocument, kind: "character" | "background" | "illustration", id: string) {
  for (const p of d.packs) p.items = p.items.filter((i) => !(i.kind === kind && i.id === id));
}
