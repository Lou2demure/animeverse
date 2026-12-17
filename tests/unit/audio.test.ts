import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_AUDIO_SETTINGS,
  EMPTY_LOCATION_AUDIO,
  MAX_AUDIO_BYTES,
  audioSettingsSchema,
  channelVolume,
  locationAudioSchema,
  parseLocationAudio,
  resolveSceneAudio,
  uiSoundFor,
  type SceneAudioCatalog,
} from "@/lib/audio/schemas";
import { sniffAudio } from "@/lib/utils/audio-sniff";
import { frameAudio, recordedFrameSchema, type RecordedFrame } from "@/lib/replay/format";
import { DemoRepository } from "@/lib/data/demo-repository";
import { defaultSettings, userSettingsSchema } from "@/lib/data/types";
import { scenarioInputSchema } from "@/lib/data/schemas";
import { resetEnvCache } from "@/lib/config/env";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(new Array(32).fill(0)));

/** A real (tiny) WAV file: 0.1 s of silence. */
function wavFile(ms = 100, rate = 8000): Uint8Array {
  const n = Math.round((rate * ms) / 1000);
  const b = new DataView(new ArrayBuffer(44 + n * 2));
  const s = (at: number, t: string) => [...t].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  s(0, "RIFF");
  b.setUint32(4, 36 + n * 2, true);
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
  b.setUint32(40, n * 2, true);
  return new Uint8Array(b.buffer);
}

const M1 = "11111111-1111-4111-8111-111111111111";
const M2 = "22222222-2222-4222-8222-222222222222";
const R1 = "33333333-3333-4333-8333-333333333333";
const L1 = "44444444-4444-4444-8444-444444444444";
const L2 = "55555555-5555-4555-8555-555555555555";

describe("audio file sniffing", () => {
  it("recognises MP3, WAV, OGG and M4A by their bytes", () => {
    expect(sniffAudio(bytes("ID3", [4, 0, 0]))?.ext).toBe("mp3");
    expect(sniffAudio(bytes([0xff, 0xfb, 0x90, 0x64]))?.ext).toBe("mp3");
    expect(sniffAudio(wavFile())?.ext).toBe("wav");
    expect(sniffAudio(bytes("OggS", [0, 2]))?.ext).toBe("ogg");
    expect(sniffAudio(bytes([0, 0, 0, 0x20], "ftypM4A "))?.ext).toBe("m4a");
  });

  it("rejects images, text and truncated files", () => {
    expect(sniffAudio(bytes([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffAudio(bytes("<html><script>"))).toBeNull();
    expect(sniffAudio(new Uint8Array([0x49, 0x44]))).toBeNull();
    // AAC ADTS (layer bits 00) is not MP3
    expect(sniffAudio(bytes([0xff, 0xf1, 0x50, 0x80]))).toBeNull();
    expect(sniffAudio(bytes("RIFF", [0, 0, 0, 0], "WEBP"))).toBeNull();
  });
});

describe("scene audio settings", () => {
  it("defaults to no audio and never throws on bad data", () => {
    expect(parseLocationAudio(undefined)).toEqual(EMPTY_LOCATION_AUDIO);
    expect(parseLocationAudio("nonsense")).toEqual(EMPTY_LOCATION_AUDIO);
    expect(parseLocationAudio({ music: { mode: "rock" } }).music.mode).toBe("keep");
    expect(EMPTY_LOCATION_AUDIO).toEqual({ music: { mode: "keep", assetId: null, loop: true, volume: 1 }, ambience: [] });
  });

  it("keeps valid environmental sounds, drops broken and repeated ones, caps the list", () => {
    const a = locationAudioSchema.parse({
      ambience: [{ assetId: R1, loop: false, volume: 0.4 }, { assetId: "not-a-uuid" }, { assetId: R1 }, ...Array.from({ length: 9 }, () => ({ assetId: crypto.randomUUID() }))],
    });
    expect(a.ambience[0]).toEqual({ assetId: R1, loop: false, volume: 0.4 });
    expect(a.ambience.filter((x) => x.assetId === R1)).toHaveLength(1);
    expect(a.ambience).toHaveLength(6);
  });

  it("is part of a scenario location, and old locations get the default", () => {
    const s = scenarioInputSchema.parse({ title: "T", locations: [{ id: L1, name: "Room" }] });
    expect(s.locations[0].audio).toEqual(EMPTY_LOCATION_AUDIO);
  });

  const cat: SceneAudioCatalog = {
    locations: {
      [L1]: { music: { mode: "track", assetId: M1, loop: true, volume: 0.5 }, ambience: [{ assetId: R1, loop: true, volume: 1 }, { assetId: M2, loop: false, volume: 1 }] },
      [L2]: { music: { mode: "silence", assetId: null, loop: true, volume: 1 }, ambience: [] },
      gone: { music: { mode: "track", assetId: "99999999-9999-4999-8999-999999999999", loop: true, volume: 1 }, ambience: [] },
    },
    assets: {
      [M1]: { id: M1, name: "Night", storagePath: "u1/audio/m1.mp3" },
      [R1]: { id: R1, name: "Rain", storagePath: "u1/audio/r1.ogg" },
    },
  };

  it("resolves a scene to playable files and skips deleted ones", () => {
    const here = resolveSceneAudio(cat, L1);
    expect(here.music).toEqual({ mode: "track", track: { id: M1, name: "Night", src: "/api/files/audio-assets/u1/audio/m1.mp3", loop: true, volume: 0.5 } });
    expect(here.ambience.map((a) => a.id)).toEqual([R1]); // M2 isn't in the library any more
    expect(resolveSceneAudio(cat, L2).music.mode).toBe("silence");
    // A track whose file was deleted doesn't silence the scene: the previous music carries on.
    expect(resolveSceneAudio(cat, "gone").music.mode).toBe("keep");
    expect(resolveSceneAudio(cat, null)).toEqual({ music: { mode: "keep", track: null }, ambience: [] });
    expect(resolveSceneAudio(undefined, L1).music.mode).toBe("keep");
  });
});

describe("player audio settings", () => {
  it("defaults, and repairs damaged values field by field", () => {
    expect(defaultSettings.audio).toEqual(DEFAULT_AUDIO_SETTINGS);
    const s = audioSettingsSchema.parse({ master: 5, music: "loud", muted: true, uiSounds: { click: { kind: "off" }, hack: { kind: "off" }, save: { kind: "asset", assetId: M1, src: "https://evil.example/x.mp3" } } });
    expect(s.master).toBe(0.8);
    expect(s.music).toBe(0.7);
    expect(s.muted).toBe(true);
    expect(uiSoundFor(s, "click")).toEqual({ kind: "off" });
    expect(uiSoundFor(s, "save")).toEqual({ kind: "builtin", set: "soft" }); // only our own file URLs are allowed
    expect(Object.keys(s.uiSounds)).not.toContain("hack");
    // Old profiles without audio settings still load.
    expect(userSettingsSchema.parse({ theme: "light" }).audio).toEqual(DEFAULT_AUDIO_SETTINGS);
  });

  it("computes channel volume from master, channel, toggle and mute", () => {
    const s = { ...DEFAULT_AUDIO_SETTINGS, master: 0.5, music: 0.8 };
    expect(channelVolume(s, "music")).toBeCloseTo(0.4);
    expect(channelVolume({ ...s, musicEnabled: false }, "music")).toBe(0);
    expect(channelVolume({ ...s, musicEnabled: false }, "sfx")).toBeGreaterThan(0);
    expect(channelVolume({ ...s, muted: true }, "ambience")).toBe(0);
  });
});

describe("replay audio", () => {
  const frame = (turn: number, audio?: unknown) =>
    recordedFrameSchema.parse({
      turn,
      stage: { locationId: null, locationName: null, background: { id: null, name: null, src: null }, characters: [], illustration: null },
      lines: [],
      ...(audio === undefined ? {} : { audio }),
    });
  const track = (id: string) => ({ mode: "track", track: { id, name: id, src: `/api/files/audio-assets/u/audio/${id}.mp3`, loop: true, volume: 1 } });

  it("reads recordings made before audio existed (no audio field)", () => {
    const f = frame(1);
    expect(f.audio).toBeUndefined();
    expect(frameAudio([f], 0)).toEqual({ music: { mode: "keep", track: null }, ambience: [] });
  });

  it("damaged audio in a frame is ignored, not fatal", () => {
    expect(frame(1, { music: 42, ambience: "x" }).audio).toEqual({ music: { mode: "keep", track: null }, ambience: [] });
  });

  it("carries music forward through scenes set to keep playing, and stops at silence", () => {
    const frames: RecordedFrame[] = [frame(1, { music: track("a"), ambience: [] }), frame(2, { music: { mode: "keep", track: null }, ambience: [] }), frame(3), frame(4, { music: { mode: "silence", track: null }, ambience: [] }), frame(5)];
    expect(frameAudio(frames, 1).music).toMatchObject({ mode: "track", track: { id: "a" } });
    expect(frameAudio(frames, 2).music).toMatchObject({ mode: "track", track: { id: "a" } }); // an old frame in between
    expect(frameAudio(frames, 4).music.mode).toBe("silence");
  });
});

describe("audio library and uploads (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-audio-"));
  const USER = { id: "aaaaaaaa-0000-4000-8000-00000000000a", email: null, isDemo: true };
  let svc: typeof import("@/lib/services/audio");
  let repo: DemoRepository;
  const saved = { ...process.env };

  beforeAll(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.DEMO_DATA_DIR = dir;
    resetEnvCache();
    svc = await import("@/lib/services/audio");
    repo = new DemoRepository(USER.id, "Sound", dir);
  });
  afterAll(() => {
    process.env = saved;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });

  const file = (b: Uint8Array, name: string, type = "audio/wav") => new File([b as Uint8Array<ArrayBuffer>], name, { type });

  it("stores a sound, measures nothing it can't trust, and lists it", async () => {
    const res = await svc.uploadAudio({ user: USER, repo }, file(wavFile(), "rainy_day-loop.wav"), { category: "ambience" }, { durationMs: 100 });
    expect(res.duplicate).toBe(false);
    expect(res.asset).toMatchObject({ name: "rainy day loop", category: "ambience", contentType: "audio/wav", durationMs: 100 });
    expect(res.asset.storagePath).toMatch(new RegExp(`^${USER.id}/audio/[0-9a-f-]+\\.wav$`));
    expect(res.asset.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await repo.listAudioAssets("ambience")).toHaveLength(1);
    expect(await repo.listAudioAssets("music")).toHaveLength(0);
  });

  it("never stores the same file twice", async () => {
    const res = await svc.uploadAudio({ user: USER, repo }, file(wavFile(), "copy.wav"), { category: "music" });
    expect(res.duplicate).toBe(true);
    expect(res.asset.name).toBe("rainy day loop");
    expect(await repo.listAudioAssets()).toHaveLength(1);
  });

  it("rejects files that aren't audio, or are too big, with a clear message", async () => {
    await expect(svc.uploadAudio({ user: USER, repo }, file(bytes([0x89, 0x50, 0x4e, 0x47]), "song.mp3", "audio/mpeg"), {})).rejects.toThrow(/supported sound file/);
    const big = new File([new Uint8Array(MAX_AUDIO_BYTES + 1)], "huge.wav", { type: "audio/wav" });
    await expect(svc.uploadAudio({ user: USER, repo }, big, {})).rejects.toThrow(/over the 15 MB limit/);
    await expect(svc.uploadAudio({ user: USER, repo }, file(new Uint8Array(), "empty.wav"), {})).rejects.toThrow(/empty/);
  });

  it("replaces a file in place and removes the old one", async () => {
    const [asset] = await repo.listAudioAssets();
    const res = await svc.uploadAudio({ user: USER, repo }, file(wavFile(200), "longer.wav"), {}, { replaceId: asset.id, durationMs: 200 });
    expect(res.asset.id).toBe(asset.id);
    expect(res.asset.name).toBe("rainy day loop");
    expect(res.asset.storagePath).not.toBe(asset.storagePath);
    expect(res.asset.durationMs).toBe(200);
    const { getFileStorage } = await import("@/lib/storage");
    expect(await getFileStorage().get("audio-assets", asset.storagePath)).toBeNull();
    expect(await getFileStorage().get("audio-assets", res.asset.storagePath)).not.toBeNull();
  });

  it("saves scene audio with a scenario, copies it on duplicate, and serves it to the player", async () => {
    const [asset] = await repo.listAudioAssets();
    const id = await repo.saveScenario(
      null,
      scenarioInputSchema.parse({
        title: "Rainy night",
        locations: [
          { id: L1, name: "Bedroom", isDefault: true, audio: { music: { mode: "silence" }, ambience: [{ assetId: asset.id, loop: true, volume: 0.6 }] } },
          { id: L2, name: "Street" },
        ],
      }),
    );
    const s = await repo.getScenario(id);
    expect(s?.locations[0].audio.ambience).toEqual([{ assetId: asset.id, loop: true, volume: 0.6 }]);
    expect(s?.locations[1].audio).toEqual(EMPTY_LOCATION_AUDIO);
    const copyId = await repo.duplicateScenario(id);
    const copy = await repo.getScenario(copyId);
    expect(copy?.locations.find((l) => l.name === "Bedroom")?.audio.music.mode).toBe("silence");

    const cat = await repo.getSceneAudio(id);
    expect(resolveSceneAudio(cat, L1).ambience[0]).toMatchObject({ id: asset.id, name: "rainy day loop", volume: 0.6 });
    // Deleting the file: the scene simply has no environmental sound any more.
    await svc.deleteAudio({ user: USER, repo }, asset.id);
    expect(resolveSceneAudio(await repo.getSceneAudio(id), L1).ambience).toEqual([]);
    expect((await repo.getScenario(id))?.locations[0].audio.music.mode).toBe("silence");
  });

  it("keeps audio settings separate from other settings", async () => {
    await repo.updateProfile({ settings: { audio: { ...DEFAULT_AUDIO_SETTINGS, muted: true, master: 0.3 } } });
    await repo.updateProfile({ settings: { theme: "light" } });
    const p = await repo.getProfile();
    expect(p.settings.theme).toBe("light");
    expect(p.settings.audio.muted).toBe(true);
    expect(p.settings.audio.master).toBe(0.3);
  });
});
