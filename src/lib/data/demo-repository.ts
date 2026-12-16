import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { env } from "@/lib/config/env";
import { NotFoundError, type DataRepository } from "./repository";
import {
  characterInputSchema,
  imageMetaSchema,
  scenarioInputSchema,
  type Character,
  type CharacterImage,
  type CharacterInput,
  type ImageMeta,
  type Scenario,
  type ScenarioInput,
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
export type DemoDocument = {
  version: 2;
  profile: Profile;
  characters: Character[];
  scenarios: Scenario[];
  sessions: StorySessionSummary[];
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
      version: 2,
      profile: {
        id: this.userId,
        displayName: this.initialName,
        avatarPath: null,
        settings: defaultSettings,
        createdAt: now(),
      },
      characters: [],
      scenarios: [],
      sessions: [],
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
    const doc = JSON.parse(raw) as DemoDocument | (Omit<DemoDocument, "version"> & { version: 1 });
    if (doc.version === 1) {
      // v1 had summaries only and no way to create content yet.
      Object.assign(doc, { version: 2, characters: [], scenarios: [] });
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
        primaryImagePath: c.images.find((i) => i.isPrimary)?.storagePath ?? null,
        updatedAt: c.updatedAt,
      }));
  }

  async getCharacter(id: string) {
    const doc = await this.read();
    return doc.characters.find((c) => c.id === id) ?? null;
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
      for (const s of d.scenarios) {
        s.cast = s.cast.filter((m) => m.characterId !== id);
        s.npcRelationships = s.npcRelationships.filter((r) => r.fromCharacterId !== id && r.toCharacterId !== id);
      }
    });
  }

  private charOrThrow(d: DemoDocument, id: string) {
    const c = d.characters.find((x) => x.id === id);
    if (!c) throw new NotFoundError("Character");
    return c;
  }

  async addCharacterImage(characterId: string, storagePath: string, meta: ImageMeta) {
    const m = imageMetaSchema.parse(meta);
    return this.mutate((d) => {
      const c = this.charOrThrow(d, characterId);
      const img: CharacterImage = {
        ...m,
        id: crypto.randomUUID(),
        storagePath,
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
    return doc.scenarios.find((s) => s.id === id) ?? null;
  }

  async saveScenario(id: string | null, input: ScenarioInput) {
    const data = scenarioInputSchema.parse(input);
    return this.mutate((d) => {
      const known = new Set(d.characters.map((c) => c.id));
      if (data.cast.some((m) => !known.has(m.characterId))) throw new NotFoundError("Cast character");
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
      d.scenarios.push(copy);
      return copy.id;
    });
  }

  async deleteScenario(id: string) {
    await this.mutate((d) => {
      const before = d.scenarios.length;
      d.scenarios = d.scenarios.filter((s) => s.id !== id);
      if (d.scenarios.length === before) throw new NotFoundError("Scenario");
    });
  }

  // ---- stories -------------------------------------------------------------
  async listSessions({ limit = 50 } = {}) {
    const doc = await this.read();
    return [...doc.sessions].sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt)).slice(0, limit);
  }

  async counts() {
    const doc = await this.read();
    return {
      characters: doc.characters.length,
      scenarios: doc.scenarios.length,
      stories: doc.sessions.length,
    };
  }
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
