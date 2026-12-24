import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_AUDIO_SETTINGS,
  DIALOGUE_AUDIO_GRACE_MS,
  audioMetaSchema,
  audioSettingsSchema,
  channelVolume,
  isLibrarySound,
  toDialogueAudio,
  type AudioAsset,
} from "@/lib/audio/schemas";
import { resetEnvCache } from "@/lib/config/env";
import { DemoRepository } from "@/lib/data/demo-repository";
import { compileScript } from "@/lib/scripts/compile";
import { copyBlock, dialogueAudioInScript, scriptContentSchema, withSpeaker, withType, type ScriptBlock, type ScriptContent } from "@/lib/scripts/format";
import { buildVisualCatalog } from "@/lib/visuals/catalog";
import { scenarioInputSchema } from "@/lib/data/schemas";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const KOBATO = uuid(1);
const [GREETING, LAUGH, GONE] = [uuid(50), uuid(51), uuid(52)];
let n = 1000;
const block = (more: Partial<ScriptBlock>): ScriptBlock => ({ id: uuid(n++), type: "narration", text: "…", ...more });
const script = (...blocks: ScriptBlock[]): ScriptContent => ({ scenes: [{ id: uuid(n++), name: "One", blocks }], names: {} });
const catalog = buildVisualCatalog({
  scenario: scenarioInputSchema.parse({ title: "Morning", cast: [{ characterId: KOBATO }] }),
  characters: [{ id: KOBATO, name: "Kobato Hasegawa", images: [] }],
  backgrounds: [],
  illustrations: [],
});
const files = {
  [GREETING]: { id: GREETING, name: "kobato greeting", src: "/api/files/audio-assets/u/audio/g.mp3", durationMs: 2100 },
  [LAUGH]: { id: LAUGH, name: "laugh", src: "/api/files/audio-assets/u/audio/l.ogg", durationMs: 600 },
};

describe("dialogue audio in the script format", () => {
  it("lets any block type carry a recording or a short clip, and nothing else", () => {
    const ok = script(
      block({ type: "dialogue", characterId: KOBATO, text: "Good morning! I've been waiting for you.", audio: { assetId: GREETING, kind: "recording" } }),
      block({ text: "She laughs.", audio: { assetId: LAUGH, kind: "clip" } }),
      block({ type: "player", text: "Morning.", audio: { assetId: GREETING, kind: "recording" } }),
      block({ text: "No audio here." }),
    );
    expect(scriptContentSchema.safeParse(ok).success).toBe(true);
    expect(scriptContentSchema.safeParse(script(block({ audio: { assetId: LAUGH, kind: "tts" } as never }))).success).toBe(false);
    expect(scriptContentSchema.safeParse(script(block({ audio: { assetId: "laugh.mp3", kind: "clip" } }))).success).toBe(false);
    expect(dialogueAudioInScript(ok)).toEqual([GREETING, LAUGH]);
  });

  it("keeps a block's audio when it is copied, retyped or given another speaker", () => {
    const b = block({ type: "dialogue", characterId: KOBATO, text: "Hi", audio: { assetId: GREETING, kind: "recording" }, voiceClipId: uuid(77) });
    expect(copyBlock(b).audio).toEqual(b.audio);
    expect(withType(b, "narration").audio).toEqual(b.audio);
    const other = withSpeaker(b, uuid(2));
    expect(other.audio).toEqual(b.audio);
    expect(other.voiceClipId).toBeUndefined();
  });
});

describe("compiling block audio", () => {
  it("attaches each block's own file, with its use, and nothing to blocks without one", () => {
    const c = script(
      block({ type: "dialogue", characterId: KOBATO, text: "Good morning!", audio: { assetId: GREETING, kind: "recording" } }),
      block({ text: "She laughs.", audio: { assetId: LAUGH, kind: "clip" } }),
      block({ text: "Quiet." }),
    );
    const { lines, problems } = compileScript(c, catalog, "You", files);
    expect(problems).toEqual([]);
    expect(lines.map((l) => l.blockAudio && [l.blockAudio.kind, l.blockAudio.name, l.blockAudio.src])).toEqual([
      ["recording", "kobato greeting", files[GREETING].src],
      ["clip", "laugh", files[LAUGH].src],
      null,
    ]);
  });

  it("plays a block whose file was deleted without audio, and says so in the editor", () => {
    const c = script(block({ text: "Hello?", audio: { assetId: GONE, kind: "recording" } }));
    const { lines, problems } = compileScript(c, catalog, "You", files);
    expect(lines[0].blockAudio).toBeNull();
    expect(lines[0].line.content).toBe("Hello?");
    expect(problems.map((p) => p.message)).toEqual(["The audio attached here is no longer available. The line plays without it."]);
  });

  it("still compiles when no audio map is given (older callers)", () => {
    expect(compileScript(script(block({ text: "x" })), catalog, "You").lines[0].blockAudio).toBeNull();
  });
});

describe("dialogue audio settings", () => {
  it("default to on at full channel volume, and old saved settings gain them", () => {
    expect(DEFAULT_AUDIO_SETTINGS).toMatchObject({ dialogue: 1, dialogueEnabled: true });
    expect(audioSettingsSchema.parse({ master: 0.5, music: 0.3 })).toMatchObject({ master: 0.5, music: 0.3, dialogue: 1, dialogueEnabled: true });
    expect(audioSettingsSchema.parse({ dialogue: 9, dialogueEnabled: "yes" })).toMatchObject({ dialogue: 1, dialogueEnabled: true });
  });

  it("are independent of music, effects, environment and character voices", () => {
    const s = { ...DEFAULT_AUDIO_SETTINGS, master: 1, dialogue: 0.5 };
    expect(channelVolume(s, "dialogue")).toBe(0.5);
    expect(channelVolume({ ...s, dialogueEnabled: false }, "dialogue")).toBe(0);
    for (const other of ["music", "sfx", "ambience", "voice"] as const) {
      expect(channelVolume({ ...s, dialogueEnabled: false, dialogue: 0 }, other)).toBe(channelVolume(s, other));
      expect(channelVolume({ ...s, [`${other}Enabled`]: false }, "dialogue")).toBe(0.5);
    }
    expect(channelVolume({ ...s, muted: true }, "dialogue")).toBe(0);
  });
});

describe("dialogue audio files", () => {
  it("are their own kind of sound: no character, kept out of the audio library", () => {
    expect(audioMetaSchema.parse({ name: "greeting", category: "dialogue" })).toMatchObject({ category: "dialogue", characterId: null, emotion: null });
    expect(audioMetaSchema.safeParse({ name: "x", category: "dialogue", characterId: KOBATO }).success).toBe(false);
    expect(isLibrarySound({ category: "dialogue" })).toBe(false);
    expect(isLibrarySound({ category: "music" })).toBe(true);
    const a = { id: GREETING, name: "g", category: "dialogue", storagePath: "u/audio/g.mp3", durationMs: 2100 } as AudioAsset;
    expect(toDialogueAudio(a)).toEqual({ id: GREETING, name: "g", src: "/api/files/audio-assets/u/audio/g.mp3", durationMs: 2100 });
    expect(toDialogueAudio({ ...a, category: "music" })).toBeNull();
  });
});

describe("dialogue audio in storage (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-dialogue-"));
  const USER = { id: "cccccccc-0000-4000-8000-00000000000c", email: null, isDemo: true };
  const saved = { ...process.env };
  let svc: typeof import("@/lib/services/audio");
  let repo: DemoRepository;

  function wav(ms: number, tone: number, name = `line-${ms}-${tone}.wav`): File {
    const rate = 8000;
    const count = Math.round((rate * ms) / 1000);
    const b = new DataView(new ArrayBuffer(44 + count * 2));
    const s = (at: number, t: string) => [...t].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
    s(0, "RIFF");
    b.setUint32(4, 36 + count * 2, true);
    s(8, "WAVE");
    s(12, "fmt ");
    b.setUint32(16, 16, true);
    b.setUint16(20, 1, true);
    b.setUint16(22, 1, true);
    b.setUint32(24, rate, true);
    b.setUint32(28, rate * 2, true);
    b.setUint16(32, 2, true);
    b.setUint16(34, 16, true);
    s(36, "data");
    b.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) b.setInt16(44 + i * 2, Math.round(Math.sin(i * tone) * 3000), true);
    return new File([b.buffer as ArrayBuffer], name, { type: "audio/wav" });
  }

  beforeAll(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.DEMO_DATA_DIR = dir;
    resetEnvCache();
    svc = await import("@/lib/services/audio");
    repo = new DemoRepository(USER.id, "Dialogue", dir);
  });
  afterAll(() => {
    process.env = saved;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });
  const ctx = () => ({ user: USER, repo });
  const storyWith = (...audio: { assetId: string; kind: "recording" | "clip" }[]) =>
    repo.createScript(null, {
      title: "Morning",
      description: "",
      playerName: "You",
      content: script(...audio.map((a) => block({ text: "line", audio: a }))),
    });

  it("uploads a recording and a clip as dialogue audio, and never mixes them up with library sounds", async () => {
    const rec = await svc.uploadAudio(ctx(), wav(400, 0.1, "kobato_greeting.wav"), { name: "kobato greeting", category: "dialogue" }, { durationMs: 400 });
    const clip = await svc.uploadAudio(ctx(), wav(150, 0.3, "laugh.wav"), { name: "laugh", category: "dialogue" });
    expect(rec.duplicate).toBe(false);
    expect(rec.asset).toMatchObject({ category: "dialogue", characterId: null, durationMs: 400, name: "kobato greeting" });
    expect(clip.asset.category).toBe("dialogue");
    // The same file again is reused; as music it is a separate library sound.
    expect((await svc.uploadAudio(ctx(), wav(400, 0.1), { category: "dialogue" })).asset.id).toBe(rec.asset.id);
    const asMusic = await svc.uploadAudio(ctx(), wav(400, 0.1), { category: "music" });
    expect(asMusic.duplicate).toBe(false);
    expect((await svc.uploadAudio(ctx(), wav(400, 0.1), { category: "dialogue" })).asset.id).toBe(rec.asset.id);
    const usage = await svc.audioUsage(ctx());
    expect(usage).toMatchObject({ files: 1, dialogueFiles: 2 });
    await expect(svc.uploadAudio(ctx(), new File([new Uint8Array(64)], "notes.wav"), { category: "dialogue" })).rejects.toThrow(/supported sound file/);
  });

  it("knows which files stories use, and clears only unused ones older than a day", async () => {
    const all = await repo.listAudioAssets("dialogue");
    const [rec, clip] = [all.find((a) => a.name === "kobato greeting")!, all.find((a) => a.name === "laugh")!];
    const extra = (await svc.uploadAudio(ctx(), wav(200, 0.7), { name: "sigh", category: "dialogue" })).asset;
    const storyId = await storyWith({ assetId: rec.id, kind: "recording" }, { assetId: clip.id, kind: "clip" });
    await storyWith({ assetId: rec.id, kind: "recording" });
    expect((await repo.dialogueAudioInUse()).sort()).toEqual([rec.id, clip.id].sort());

    // Unused but recent (undo is still possible): kept.
    expect(await svc.pruneDialogueAudio(ctx())).toBe(0);
    const later = Date.now() + DIALOGUE_AUDIO_GRACE_MS + 60_000;
    expect(await svc.pruneDialogueAudio(ctx(), later)).toBe(1);
    expect((await repo.listAudioAssets("dialogue")).map((a) => a.id).sort()).toEqual([rec.id, clip.id].sort());
    expect(await repo.getAudioAsset(extra.id)).toBeNull();
    // Library sounds are never touched by the cleanup.
    expect((await repo.listAudioAssets("music")).length).toBe(1);

    // Deleting a story frees the clip only it used; the shared recording stays.
    await repo.deleteScript(storyId);
    expect(await svc.pruneDialogueAudio(ctx(), later)).toBe(1);
    expect((await repo.listAudioAssets("dialogue")).map((a) => a.id)).toEqual([rec.id]);
  });
});

describe("dialogue audio has no path to the AI", () => {
  const root = path.resolve(__dirname, "../..");
  // The in-memory upload rate limiter lives under lib/ai but is plain code with no AI client.
  const FORBIDDEN = [/^src\/lib\/ai\/(?!types\.ts$|rate-limit\.ts$)/, /^@anthropic-ai\//];
  const resolve = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? path.join(root, "src", spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
    if (!base) return spec;
    for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) if (existsSync(base + ext) && statSync(base + ext).isFile()) return base + ext;
    return null;
  };
  const closure = (entry: string) => {
    const seen = new Set<string>();
    const stack = [path.join(root, entry)];
    while (stack.length) {
      const f = stack.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      if (!f.startsWith(root)) continue;
      for (const m of readFileSync(f, "utf8").matchAll(/(?:import|export)\s+(?!type\s)[^"';]*?from\s+["']([^"']+)["']|import\s*\(?\s*["']([^"']+)["']/g)) {
        const r = resolve(f, m[1] ?? m[2]);
        if (r) stack.push(r);
      }
    }
    return [...seen].map((f) => (f.startsWith(root) ? path.relative(root, f) : f));
  };
  it.each([
    "src/lib/audio/actions.ts",
    "src/app/api/audio/upload/route.ts",
    "src/components/scripts/block-audio-editor.tsx",
    "src/components/audio/dialogue-audio.tsx",
    "src/components/scripts/script-player.tsx",
    "src/lib/services/audio.ts",
  ])("%s", (entry) => {
    const found = closure(entry);
    expect(found.length).toBeGreaterThan(3);
    expect(found.filter((f) => FORBIDDEN.some((re) => re.test(f)))).toEqual([]);
  });
});

