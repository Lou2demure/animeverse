import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CHARACTER_FIELDS } from "@/components/characters/character-fields";
import { audioSettingsSchema } from "@/lib/audio/schemas";
import { resetEnvCache } from "@/lib/config/env";
import { DemoRepository } from "@/lib/data/demo-repository";
import { characterFormSchema, characterInputSchema } from "@/lib/data/schemas";
import { scriptBlockSchema } from "@/lib/scripts/format";

const LEGACY = {
  personality: { traits: ["proud"], secrets: ["Writes anonymous letters"] },
  background: { biography: "Grew up on the island." },
  behavior: { speechStyle: "Formal.", sampleLines: ["Good morning."] },
  defaultRelationship: { type: "rivals", notes: "Met at camp." },
} as const;

describe("the simplified character form", () => {
  it("only needs a name, and has none of the storyteller's fields", () => {
    const form = characterFormSchema.parse({ name: "Hikari", ...LEGACY });
    for (const key of Object.keys(LEGACY)) expect(form).not.toHaveProperty(key);
    for (const f of CHARACTER_FIELDS) expect(Object.keys(characterFormSchema.shape)).toContain(f.path);
    expect(characterFormSchema.safeParse({ name: " " }).success).toBe(false);
  });
});

describe("existing characters (demo storage)", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "av-form-"));
  const USER = { id: "bbbbbbbb-0000-4000-8000-00000000000c", email: null, isDemo: true };
  const saved = { ...process.env };
  let repo: DemoRepository;
  let characters: typeof import("@/lib/services/characters");
  let audio: typeof import("@/lib/services/audio");
  const ctx = () => ({ user: USER, repo });
  const file = { storagePath: `${USER.id}/audio/old.wav`, contentType: "audio/wav", byteSize: 100, durationMs: 300, contentHash: "a".repeat(64) };

  beforeAll(async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    process.env.DEMO_DATA_DIR = dir;
    resetEnvCache();
    characters = await import("@/lib/services/characters");
    audio = await import("@/lib/services/audio");
    repo = new DemoRepository(USER.id, "Form", dir);
  });
  afterAll(() => {
    process.env = saved;
    resetEnvCache();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keep their older details when the form is saved", async () => {
    const id = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Hikari", ...LEGACY }));
    await characters.saveCharacter(ctx(), id, characterFormSchema.parse({ name: "Hikari T.", tagline: "New hook" }));
    const after = await repo.getCharacter(id);
    expect(after).toMatchObject({ name: "Hikari T.", tagline: "New hook", ...LEGACY });
  });

  it("new characters save without them, and a missing character is an error", async () => {
    const id = await characters.saveCharacter(ctx(), null, characterFormSchema.parse({ name: "Ren" }));
    expect((await repo.getCharacter(id))?.defaultRelationship.type).toBe("strangers");
    await expect(characters.saveCharacter(ctx(), "99999999-9999-4999-8999-999999999999", characterFormSchema.parse({ name: "X" }))).rejects.toThrow(/not found/i);
  });

  it("stored voice clips are kept until their character is deleted, but none can be added", async () => {
    const id = await repo.saveCharacter(null, characterInputSchema.parse({ name: "Kobato" }));
    const clip = await repo.addAudioAsset(file, { name: "Hm", category: "voice", characterId: id, emotion: "normal", tags: [] });
    await characters.saveCharacter(ctx(), id, characterFormSchema.parse({ name: "Kobato H." }));
    expect((await repo.listVoiceClips([id])).map((c) => c.id)).toEqual([clip.id]);

    const wav = new File([new TextEncoder().encode("RIFF\0\0\0\0WAVEfmt "), new Uint8Array(64)], "hm.wav", { type: "audio/wav" });
    await expect(audio.uploadAudio(ctx(), wav, { category: "voice", characterId: id, emotion: "normal" })).rejects.toThrow(/no longer available/);

    await characters.deleteCharacter(ctx(), id);
    expect(await repo.listVoiceClips([id])).toEqual([]);
  });
});

describe("data saved while character voices existed", () => {
  it("still loads: sound settings and script blocks", () => {
    const settings = audioSettingsSchema.parse({ master: 0.5, voice: 0.2, voiceEnabled: false, voiceFrequency: "every", dialogue: 0.7 });
    expect(settings).toMatchObject({ master: 0.5, dialogue: 0.7 });
    expect(settings).not.toHaveProperty("voiceFrequency");
    const id = "11111111-1111-4111-8111-111111111111";
    expect(scriptBlockSchema.parse({ id, type: "dialogue", text: "Hi", voiceClipId: id }).voiceClipId).toBe(id);
  });
});
