import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emotionForLine, emotionOfExpression, emotionSearchOrder, VOICE_EMOTIONS } from "@/lib/voice/emotions";
import { avoidWindow, chooseVoiceClip, decideVoice, VOICE_FREQUENCIES, voiceChance, type VoiceClip } from "@/lib/voice/select";
import { DEFAULT_AUDIO_SETTINGS, MAX_VOICE_BYTES, audioMetaSchema, audioSettingsSchema, channelVolume, toVoiceClip, voiceClipsByCharacter } from "@/lib/audio/schemas";
import { recordedLineSchema } from "@/lib/replay/format";
import { DemoRepository } from "@/lib/data/demo-repository";
import { characterInputSchema } from "@/lib/data/schemas";
import { resetEnvCache } from "@/lib/config/env";

/** A seeded random source, so the statistics below are repeatable. */
function seeded(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const clip = (id: string, emotion: VoiceClip["emotion"], characterId = "kobato"): VoiceClip => ({ id, characterId, name: id, emotion, src: `/api/files/audio-assets/u/audio/${id}.ogg`, durationMs: 1200 });

describe("voice emotions come from the line's expression", () => {
  it("maps expressions (and expression families) to voice categories", () => {
    expect(emotionOfExpression("embarrassed")).toBe("embarrassed");
    expect(emotionOfExpression("blushing")).toBe("embarrassed");
    expect(emotionOfExpression("smug_grin")).toBe("happy");
    expect(emotionOfExpression("Teary Eyes")).toBe(null);
    expect(emotionOfExpression("crying")).toBe("crying");
    expect(emotionOfExpression("laughing")).toBe("laughing");
    expect(emotionOfExpression("furious")).toBe("angry");
    expect(emotionOfExpression("neutral")).toBe("normal");
    expect(emotionOfExpression(null)).toBe(null);
    // Every category can be named directly.
    for (const e of VOICE_EMOTIONS) expect(emotionOfExpression(e.value)).toBe(e.value);
  });

  it("keeps the creator's expression; text only helps when the expression is neutral or missing", () => {
    expect(emotionForLine({ expression: "angry", content: "Hello? Are you there?" })).toBe("angry");
    expect(emotionForLine({ expression: null, content: "You really remembered?" })).toBe("questioning");
    expect(emotionForLine({ expression: "neutral", content: "Good morning, senpai." })).toBe("greeting");
    expect(emotionForLine({ expression: null, content: "Ahaha, you're hopeless." })).toBe("laughing");
    expect(emotionForLine({ expression: null, content: "The bell rang." })).toBe("normal");
  });

  it("falls back to a related category, then Normal", () => {
    expect(emotionSearchOrder("laughing")).toEqual(["laughing", "happy", "normal"]);
    expect(emotionSearchOrder("angry")).toEqual(["angry", "normal"]);
    expect(emotionSearchOrder("normal")).toEqual(["normal"]);
  });
});

describe("choosing a clip", () => {
  const lib = [clip("n1", "normal"), clip("n2", "normal"), clip("e1", "embarrassed"), clip("e2", "embarrassed"), clip("e3", "embarrassed"), clip("h1", "happy")];

  it("uses the line's category, then falls back, and gives nothing with no clips", () => {
    expect(chooseVoiceClip(lib, "embarrassed", [])?.clip.emotion).toBe("embarrassed");
    expect(chooseVoiceClip(lib, "laughing", [])).toMatchObject({ from: "happy", clip: { id: "h1" } });
    expect(chooseVoiceClip(lib, "angry", [])?.from).toBe("normal");
    expect(chooseVoiceClip([], "happy", [])).toBeNull();
    expect(chooseVoiceClip([clip("x", "happy")], "angry", [])).toBeNull(); // no Normal clip to fall back to
  });

  it("never repeats the same clip twice in a row, and cycles through a category", () => {
    const rng = seeded(7);
    const recent: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const { clip: c } = chooseVoiceClip(lib, "embarrassed", recent, rng)!;
      expect(c.id).not.toBe(recent.at(-1));
      recent.push(c.id);
      seen.add(c.id);
    }
    expect(seen).toEqual(new Set(["e1", "e2", "e3"]));
    // Each of the three is used a fair share of the time.
    for (const id of seen) expect(recent.filter((r) => r === id).length).toBeGreaterThan(70);
  });

  it("lets a lone clip repeat", () => {
    expect(chooseVoiceClip(lib, "happy", ["h1", "h1"])?.clip.id).toBe("h1");
    expect(avoidWindow(1)).toBe(0);
    expect(avoidWindow(2)).toBe(1);
    expect(avoidWindow(6)).toBe(3);
  });

  it("keeps each character's history separate", () => {
    const a = [clip("a1", "normal", "a"), clip("a2", "normal", "a")];
    const b = [clip("b1", "normal", "b"), clip("b2", "normal", "b")];
    const history: Record<string, string[]> = { a: ["a1"], b: ["b2"] };
    expect(chooseVoiceClip(a, "normal", history.a)?.clip.id).toBe("a2");
    expect(chooseVoiceClip(b, "normal", history.b)?.clip.id).toBe("b1");
  });
});

describe("deciding whether a line speaks", () => {
  const voices: Record<string, VoiceClip[]> = { kobato: [clip("k-n", "normal"), clip("k-e", "embarrassed"), clip("k-e2", "embarrassed")], aoi: [clip("a-n", "normal", "aoi")] };
  const of = (id: string) => voices[id] ?? [];
  const line = (over: Partial<Parameters<typeof decideVoice>[0]> = {}) => ({ kind: "dialogue", speakerId: "kobato", expression: "embarrassed", content: "You really remembered?", ...over });

  it("speaks only for characters' spoken lines with clips", () => {
    const opts = { frequency: "every" as const, recent: () => [], rng: () => 0 };
    expect(decideVoice(line({ kind: "narration" }), of, opts)).toBeNull();
    expect(decideVoice(line({ kind: "thought" }), of, opts)).toBeNull();
    expect(decideVoice(line({ kind: "player", speakerId: null }), of, opts)).toBeNull();
    expect(decideVoice(line({ speakerId: "no-clips" }), of, opts)).toBeNull();
    expect(decideVoice(line(), of, opts)).toMatchObject({ reason: "auto", emotion: "embarrassed", clip: { emotion: "embarrassed" } });
    // Each character uses their own library.
    expect(decideVoice(line({ speakerId: "aoi" }), of, opts)?.clip.id).toBe("a-n");
  });

  it("a manually chosen clip always plays, whatever the frequency; a deleted one falls back", () => {
    const never = { frequency: "rarely" as const, recent: () => [], rng: () => 0.99 };
    expect(decideVoice(line({ voiceClipId: "k-n" }), of, never)).toMatchObject({ reason: "manual", clip: { id: "k-n" } });
    expect(decideVoice(line({ voiceClipId: "gone" }), of, never)).toBeNull(); // falls back to automatic, which the roll skips
    expect(decideVoice(line({ voiceClipId: "a-n" }), of, { ...never, rng: () => 0 })?.reason).toBe("auto"); // another character's clip is ignored
  });

  it("plays about as often as the frequency setting says", () => {
    for (const f of VOICE_FREQUENCIES) {
      const rng = seeded(11);
      let spoke = 0;
      for (let i = 0; i < 4000; i++) if (decideVoice(line(), of, { frequency: f.value, recent: () => [], rng })) spoke++;
      expect(spoke / 4000).toBeCloseTo(f.chance, 1);
    }
    expect(voiceChance("every")).toBe(1);
    expect(voiceChance("rarely")).toBeLessThan(voiceChance("occasionally"));
    expect(voiceChance("occasionally")).toBeLessThan(voiceChance("frequently"));
  });
});

describe("voice settings", () => {
  it("default to on, Occasionally, with their own volume", () => {
    expect(DEFAULT_AUDIO_SETTINGS).toMatchObject({ voice: 0.9, voiceEnabled: true, voiceFrequency: "occasionally" });
    expect(channelVolume(DEFAULT_AUDIO_SETTINGS, "voice")).toBeCloseTo(0.72);
  });

  it("are independent of music, effects and ambience, and respect mute", () => {
    const s = { ...DEFAULT_AUDIO_SETTINGS, musicEnabled: false, sfxEnabled: false, ambienceEnabled: false };
    expect(channelVolume(s, "voice")).toBeGreaterThan(0);
    expect(channelVolume({ ...DEFAULT_AUDIO_SETTINGS, voiceEnabled: false }, "voice")).toBe(0);
    expect(channelVolume({ ...DEFAULT_AUDIO_SETTINGS, voiceEnabled: false }, "music")).toBeGreaterThan(0);
    expect(channelVolume({ ...DEFAULT_AUDIO_SETTINGS, muted: true }, "voice")).toBe(0);
  });

  it("load from Phase 1 settings (no voice fields) and survive bad values", () => {
    const old = { master: 0.5, music: 0.3, sfx: 0.6, ambience: 0.7, musicEnabled: true, sfxEnabled: true, ambienceEnabled: true, muted: false, uiSounds: {} };
    expect(audioSettingsSchema.parse(old)).toMatchObject({ master: 0.5, voice: 0.9, voiceEnabled: true, voiceFrequency: "occasionally" });
    expect(audioSettingsSchema.parse({ ...old, voiceFrequency: "always!!", voice: 7 })).toMatchObject({ voiceFrequency: "occasionally", voice: 0.9 });
  });
});

describe("voice clip records", () => {
  it("need a character and an emotion; library sounds have neither", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(audioMetaSchema.safeParse({ name: "a", category: "voice", characterId: id, emotion: "happy" }).success).toBe(true);
    expect(audioMetaSchema.safeParse({ name: "a", category: "voice", characterId: id }).success).toBe(false);
    expect(audioMetaSchema.safeParse({ name: "a", category: "voice", emotion: "happy" }).success).toBe(false);
    expect(audioMetaSchema.safeParse({ name: "a", category: "music", characterId: id, emotion: "happy" }).success).toBe(false);
    expect(audioMetaSchema.safeParse({ name: "a", category: "music" }).success).toBe(true);
  });

  it("recorded lines accept a voice choice, and older lines without one still read", () => {
    const base = { kind: "dialogue", speakerId: "c", speakerName: "C", content: "Hi", expression: null, sprite: null };
    expect(recordedLineSchema.parse(base).voiceClipId).toBeUndefined();
    expect(recordedLineSchema.parse({ ...base, voiceClipId: "x", seq: 4 })).toMatchObject({ voiceClipId: "x", seq: 4 });
    expect(recordedLineSchema.parse({ ...base, voiceClipId: 12 }).voiceClipId).toBeNull();
  });
});

describe("voice clips in storage (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-voice-"));
  const USER = { id: "bbbbbbbb-0000-4000-8000-00000000000b", email: null, isDemo: true };
  let svc: typeof import("@/lib/services/audio");
  let voiceSvc: typeof import("@/lib/services/voice");
  let charSvc: typeof import("@/lib/services/characters");
  let repo: DemoRepository;
  const saved = { ...process.env };
  let kobato = "";
  let aoi = "";

  function wav(ms: number, tone = 0): File {
    const rate = 8000;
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
    for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, tone ? Math.round(Math.sin(i * tone) * 3000) : 0, true);
    return new File([b.buffer as ArrayBuffer], `clip-${ms}-${tone}.wav`, { type: "audio/wav" });
  }

  beforeAll(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.DEMO_DATA_DIR = dir;
    resetEnvCache();
    svc = await import("@/lib/services/audio");
    voiceSvc = await import("@/lib/services/voice");
    charSvc = await import("@/lib/services/characters");
    repo = new DemoRepository(USER.id, "Voice", dir);
    kobato = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Kobato" }));
    aoi = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Aoi" }));
  });
  afterAll(() => {
    process.env = saved;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });

  const ctx = () => ({ user: USER, repo });

  it("stores clips in a character's own library, by emotion", async () => {
    const a = await svc.uploadAudio(ctx(), wav(300, 0.1), { name: "Kobato_Embarrassed_01", category: "voice", characterId: kobato, emotion: "embarrassed" }, { durationMs: 300 });
    const b = await svc.uploadAudio(ctx(), wav(300, 0.2), { category: "voice", characterId: kobato, emotion: "normal" });
    expect(a.asset).toMatchObject({ category: "voice", characterId: kobato, emotion: "embarrassed", name: "Kobato_Embarrassed_01", durationMs: 300 });
    expect(b.asset.emotion).toBe("normal");
    const clips = await repo.listVoiceClips([kobato]);
    expect(clips.map((c) => c.emotion).sort()).toEqual(["embarrassed", "normal"]);
    expect(await repo.listVoiceClips([aoi])).toEqual([]);
    expect(voiceClipsByCharacter(clips)[kobato]).toHaveLength(2);
    expect(toVoiceClip(clips[0])?.src).toMatch(/^\/api\/files\/audio-assets\//);
  });

  it("checks duplicates per character, never across characters or the audio library", async () => {
    const again = await svc.uploadAudio(ctx(), wav(300, 0.1), { category: "voice", characterId: kobato, emotion: "happy" });
    expect(again.duplicate).toBe(true);
    const forAoi = await svc.uploadAudio(ctx(), wav(300, 0.1), { category: "voice", characterId: aoi, emotion: "normal" });
    expect(forAoi.duplicate).toBe(false);
    expect(forAoi.asset.characterId).toBe(aoi);
    const asMusic = await svc.uploadAudio(ctx(), wav(300, 0.1), { category: "music" });
    expect(asMusic.duplicate).toBe(false);
    expect(asMusic.asset.characterId).toBeNull();
  });

  it("refuses clips for missing characters, oversized clips and missing emotions", async () => {
    await expect(svc.uploadAudio(ctx(), wav(100, 0.3), { category: "voice", characterId: "99999999-9999-4999-8999-999999999999", emotion: "happy" })).rejects.toThrow(/not found/i);
    const big = new File([new Uint8Array(MAX_VOICE_BYTES + 1)], "long.wav", { type: "audio/wav" });
    await expect(svc.uploadAudio(ctx(), big, { category: "voice", characterId: kobato, emotion: "happy" })).rejects.toThrow(/over the 5 MB limit for voice clips/);
    await expect(svc.uploadAudio(ctx(), wav(100, 0.4), { category: "voice", characterId: kobato })).rejects.toThrow(/character and an emotion/);
  });

  it("renames and moves clips between emotions; a clip stays the character's", async () => {
    const [c] = (await repo.listVoiceClips([kobato])).filter((x) => x.emotion === "normal");
    await repo.updateAudioAsset(c.id, { name: "Kobato hm", emotion: "questioning", category: "music" });
    const after = await repo.getAudioAsset(c.id);
    expect(after).toMatchObject({ name: "Kobato hm", emotion: "questioning", category: "voice", characterId: kobato });
  });

  it("keeps a voice choice on a replay line, only with the speaker's own clips", async () => {
    const [kClip] = await repo.listVoiceClips([kobato]);
    const [aClip] = await repo.listVoiceClips([aoi]);
    const frame = { turn: 1, lines: [{ kind: "narration", speakerId: null, content: "Rain." }, { kind: "dialogue", speakerId: kobato, content: "You really remembered?" }] };
    // Recordings only come from the old AI storyteller, so put one straight into the store.
    const recId = "77777777-7777-4777-8777-777777777777";
    const at = new Date().toISOString();
    await repo.mutate((d) => {
      d.recordings = [
        {
          id: recId,
          sessionId: null,
          scenarioId: null,
          kind: "snapshot",
          status: "completed",
          formatVersion: 1,
          title: "T",
          header: { title: "T", scenarioId: null, scenarioTitle: "S", protagonistName: "Rin", cast: [], theme: null, cover: null },
          ending: null,
          turnCount: 1,
          durationSeconds: null,
          position: null,
          startedAt: at,
          completedAt: at,
          frames: [],
        },
      ];
    });
    await repo.putRecordingFrames(recId, [{ turn: 1, frame }]);
    await voiceSvc.assignRecordingLineVoice(ctx(), recId, 1, 1, kClip.id);
    const lineOf = async () => ((await repo.getRecording(recId))!.frames[0].frame as typeof frame & { lines: { voiceClipId?: string }[] }).lines[1];
    expect((await lineOf()).voiceClipId).toBe(kClip.id);
    await expect(voiceSvc.assignRecordingLineVoice(ctx(), recId, 1, 1, aClip.id)).rejects.toThrow(/another character/);
    await expect(voiceSvc.assignRecordingLineVoice(ctx(), recId, 1, 0, kClip.id)).rejects.toThrow(/spoken lines/);
    await voiceSvc.assignRecordingLineVoice(ctx(), recId, 1, 1, null);
    expect((await lineOf()).voiceClipId).toBeUndefined();
  });

  it("deleting a character deletes its voice clips and their files, and nothing else", async () => {
    const clips = await repo.listVoiceClips([kobato]);
    expect(clips.length).toBeGreaterThan(0);
    await charSvc.deleteCharacter(ctx(), kobato);
    expect(await repo.listVoiceClips([kobato])).toEqual([]);
    const { getFileStorage } = await import("@/lib/storage");
    for (const c of clips) expect(await getFileStorage().get("audio-assets", c.storagePath)).toBeNull();
    expect(await repo.listVoiceClips([aoi])).toHaveLength(1);
    expect((await repo.listAudioAssets("music")).length).toBe(1);
    const usage = await svc.audioUsage(ctx());
    expect(usage).toMatchObject({ files: 1, voiceClips: 1 });
  });
});
