import type { StageDisplay } from "@/lib/visuals/display";
import type { AudioAsset, AudioMeta, AudioMetaPatch, SceneAudioCatalog, StoredAudioCategory, StoredAudioFile } from "@/lib/audio/schemas";
import type {
  AssetPack,
  AssetPackInput,
  Character,
  CharacterImage,
  CharacterInput,
  ImageMeta,
  LibraryAsset,
  LibraryKind,
  LibraryMeta,
  Scenario,
  ScenarioInput,
  StoredImageFile,
} from "./schemas";
import type {
  CharacterSummary,
  LibraryCounts,
  Profile,
  ProfileUpdate,
  ScenarioSummary,
  StorySessionSummary,
} from "./types";
import type { StoryState } from "@/lib/story/types";
import type { VisualInstruction } from "@/lib/visuals/resolve";
import type { SaveScriptResult, ScriptInput, ScriptPosition, ScriptSummary, StoredScript } from "@/lib/scripts/format";
import type { RecordingSummary, StoredRecording } from "@/lib/replay/format";

/**
 * User-scoped data access. Each implementation only ever reads/writes the
 * signed-in user's data:
 *   - SupabaseRepository relies on RLS (the client carries the user's JWT)
 *     and uses SQL functions for multi-table saves (one transaction).
 *   - DemoRepository keeps one JSON document per demo user on disk.
 *
 * File bytes are not handled here; see lib/services (repo + storage).
 */
export interface DataRepository {
  readonly kind: "supabase" | "demo";

  // profile
  getProfile(): Promise<Profile>;
  updateProfile(update: ProfileUpdate): Promise<Profile>;

  // characters
  listCharacters(opts?: { limit?: number }): Promise<CharacterSummary[]>;
  getCharacter(id: string): Promise<Character | null>;
  /** Creates when id is null. Returns the character id. */
  saveCharacter(id: string | null, input: CharacterInput): Promise<string>;
  /** Copies the character and profile, not images. Returns the new id. */
  duplicateCharacter(id: string): Promise<string>;
  deleteCharacter(id: string): Promise<void>;
  /**
   * Live display settings for a story: the characters' sprite defaults, the
   * scenario's per-location overrides and its dialogue theme. Missing rows
   * give defaults (a deleted scenario or character never breaks playback).
   */
  getStageDisplay(scenarioId: string | null, characterIds: string[]): Promise<StageDisplay>;

  // character images (metadata only; bytes live in storage)
  /** Every character's images, keyed by character id (asset manager). */
  /** Images by character. Pass ids to load only those characters (cheaper for big libraries). */
  listAllCharacterImages(characterIds?: string[]): Promise<Record<string, CharacterImage[]>>;
  addCharacterImage(characterId: string, file: StoredImageFile, meta: ImageMeta): Promise<CharacterImage>;
  updateCharacterImage(characterId: string, imageId: string, meta: Partial<ImageMeta>): Promise<void>;
  /** Points the image at a new file. Returns the previous file so it can be removed. */
  replaceCharacterImageFile(characterId: string, imageId: string, file: StoredImageFile): Promise<StoredImageFile>;
  moveCharacterImage(characterId: string, imageId: string, toCharacterId: string): Promise<void>;
  setPrimaryImage(characterId: string, imageId: string): Promise<void>;
  deleteCharacterImage(characterId: string, imageId: string): Promise<void>;

  // background and illustration libraries
  listLibraryAssets<K extends LibraryKind>(kind: K): Promise<LibraryAsset<K>[]>;
  getLibraryAsset<K extends LibraryKind>(kind: K, id: string): Promise<LibraryAsset<K> | null>;
  addLibraryAsset<K extends LibraryKind>(kind: K, file: StoredImageFile, meta: LibraryMeta<K>): Promise<LibraryAsset<K>>;
  updateLibraryAsset<K extends LibraryKind>(kind: K, id: string, meta: Partial<LibraryMeta<K>>): Promise<void>;
  replaceLibraryAssetFile(kind: LibraryKind, id: string, file: StoredImageFile): Promise<StoredImageFile>;
  /** Also clears location backgrounds / removes illustration triggers that used it. */
  deleteLibraryAsset(kind: LibraryKind, id: string): Promise<void>;
  /** Where each background and illustration is used, across the user's scenarios. */
  listAssetUsage(): Promise<AssetUsage>;
  setLocationBackground(scenarioId: string, locationId: string, backgroundId: string | null): Promise<void>;

  // audio library (metadata only; bytes live in the audio-assets bucket)
  /** Every stored sound, character voice clips included (filter with isLibrarySound for the Audio library). */
  listAudioAssets(category?: StoredAudioCategory): Promise<AudioAsset[]>;
  getAudioAsset(id: string): Promise<AudioAsset | null>;
  /**
   * The user's sound with exactly these bytes (sha-256), so a file is never
   * stored twice. Scoped: library sounds (characterId null) or one character's
   * voice clips.
   */
  findAudioAssetByHash(contentHash: string, scope: { characterId: string | null; dialogue?: boolean }): Promise<AudioAsset | null>;
  /** Ids of the dialogue audio files any block of any of the user's stories points at. */
  dialogueAudioInUse(): Promise<string[]>;
  addAudioAsset(file: StoredAudioFile, meta: AudioMeta): Promise<AudioAsset>;
  updateAudioAsset(id: string, patch: AudioMetaPatch): Promise<void>;
  /** Voice clips of these characters (all of the user's characters when omitted). */
  listVoiceClips(characterIds?: string[]): Promise<AudioAsset[]>;
  /** Points the asset at a new file. Returns the previous file so it can be removed. */
  replaceAudioAssetFile(id: string, file: StoredAudioFile): Promise<StoredAudioFile>;
  /** Scenes that used it simply skip it from then on. */
  deleteAudioAsset(id: string): Promise<void>;
  /**
   * Live scene audio for a story: each location's music and environmental
   * sounds, and the files they use. Missing rows give no audio (a deleted
   * scenario or file never breaks playback).
   */
  getSceneAudio(scenarioId: string | null): Promise<SceneAudioCatalog>;

  // asset packs (reusable bundles; items reference the user's own assets)
  listAssetPacks(): Promise<AssetPack[]>;
  getAssetPack(id: string): Promise<AssetPack | null>;
  /** Creates when id is null; replaces name, description and items. Returns the id. */
  saveAssetPack(id: string | null, input: AssetPackInput): Promise<string>;
  deleteAssetPack(id: string): Promise<void>;

  // scenarios
  listScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  listPublicScenarios(opts?: { limit?: number }): Promise<ScenarioSummary[]>;
  getScenario(id: string): Promise<Scenario | null>;
  saveScenario(id: string | null, input: ScenarioInput): Promise<string>;
  duplicateScenario(id: string): Promise<string>;
  deleteScenario(id: string): Promise<void>;

  // stories written in the script editor
  /** Every script, last edited first, without its content. */
  listScripts(opts?: { limit?: number }): Promise<ScriptSummary[]>;
  /** A script with its content (raw JSON; check with parseScript). */
  getScript(id: string): Promise<StoredScript | null>;
  createScript(scenarioId: string | null, input: ScriptInput): Promise<string>;
  /**
   * Replaces the script if it is still at `expectedRevision`. Otherwise it
   * changes nothing and says which revision is stored, and whether this same
   * editor window wrote it (its last save arrived but the answer was lost).
   */
  saveScript(id: string, expectedRevision: number, editorId: string, input: ScriptInput): Promise<SaveScriptResult>;
  /** Remembers where the reader stopped. Never touches the script or its revision. */
  saveScriptPosition(id: string, position: ScriptPosition | null): Promise<void>;
  /** Sets or clears (null) the thumbnail and returns the file it replaced. Never touches the script or its revision. */
  setScriptThumbnail(id: string, path: string | null): Promise<string | null>;
  /** Returns the thumbnail file the story leaves behind. */
  deleteScript(id: string): Promise<string | null>;

  // stories played with the old AI storyteller (kept, read-only)
  listSessions(opts?: { limit?: number }): Promise<StorySessionSummary[]>;
  /** Full play state. Messages are the most recent `messageLimit` (default 80). */
  getStory(id: string, opts?: { messageLimit?: number }): Promise<StoryState | null>;
  deleteStory(id: string): Promise<void>;
  /** The stage saved after each turn (to rebuild scenes played before recording existed). */
  getTurnStages(storyId: string): Promise<TurnStage[]>;

  // playthrough recordings (replayed without AI; see src/lib/replay)
  /** Every recording, newest first, without frames. */
  listRecordings(): Promise<RecordingSummary[]>;
  /** A recording with all its frames (raw JSON; check with parseRecording). */
  getRecording(id: string): Promise<StoredRecording | null>;
  /** The recording that grows with this story, and which turns it already has. */
  findLiveRecording(sessionId: string): Promise<{ id: string; status: StoredRecording["status"]; turns: number[] } | null>;
  /** Adds or replaces frames by turn. */
  putRecordingFrames(id: string, frames: { turn: number; frame: unknown }[]): Promise<void>;
  /** null clears it. */
  saveReplayPosition(id: string, position: unknown | null): Promise<void>;
  deleteRecording(id: string): Promise<void>;

  counts(): Promise<LibraryCounts>;
}

export type TurnStage = { turn: number; stage: VisualInstruction | null; locationId: string | null; recordedAt: string | null };

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

export type AssetUsage = {
  locations: { scenarioId: string; scenarioTitle: string; locationId: string; locationName: string; backgroundId: string | null }[];
  illustrations: { scenarioId: string; scenarioTitle: string; illustrationId: string; trigger: string }[];
};
