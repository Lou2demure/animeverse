import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { env } from "@/lib/config/env";
import type { DataRepository } from "./repository";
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
  version: 1;
  profile: Profile;
  characters: CharacterSummary[];
  scenarios: ScenarioSummary[];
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
      version: 1,
      profile: {
        id: this.userId,
        displayName: this.initialName,
        avatarPath: null,
        settings: defaultSettings,
        createdAt: new Date().toISOString(),
      },
      characters: [],
      scenarios: [],
      sessions: [],
    };
  }

  async read(): Promise<DemoDocument> {
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const doc = JSON.parse(raw) as DemoDocument;
      doc.profile.settings = userSettingsSchema.parse(doc.profile.settings ?? {});
      return doc;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return this.fresh();
      throw err;
    }
  }

  async mutate(fn: (doc: DemoDocument) => void): Promise<DemoDocument> {
    return withLock(this.file, async () => {
      const doc = await this.read();
      fn(doc);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(doc, null, 2));
      await fs.rename(tmp, this.file);
      return doc;
    });
  }

  async getProfile() {
    return (await this.read()).profile;
  }

  async updateProfile(update: ProfileUpdate) {
    const doc = await this.mutate((d) => {
      if (update.displayName) d.profile.displayName = update.displayName;
      if (update.settings) {
        d.profile.settings = userSettingsSchema.parse({ ...d.profile.settings, ...update.settings });
      }
    });
    return doc.profile;
  }

  async listCharacters({ limit = 50 } = {}) {
    const doc = await this.read();
    return [...doc.characters].sort(byUpdatedDesc).slice(0, limit);
  }

  async listScenarios({ limit = 50 } = {}) {
    const doc = await this.read();
    return [...doc.scenarios].sort(byUpdatedDesc).slice(0, limit);
  }

  async listPublicScenarios() {
    // Demo users are isolated from each other; community content needs Supabase.
    return [];
  }

  async listSessions({ limit = 50 } = {}) {
    const doc = await this.read();
    return [...doc.sessions]
      .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
      .slice(0, limit);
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

function byUpdatedDesc(a: { updatedAt: string }, b: { updatedAt: string }) {
  return b.updatedAt.localeCompare(a.updatedAt);
}
