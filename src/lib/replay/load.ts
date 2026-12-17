import "server-only";
import type { DataRepository } from "@/lib/data/repository";
import { parseRecording, recordingAssetIds, RecordingUnreadableError, type Recording } from "./format";

/**
 * Loads a recording for Replay Mode. Reads only the recording and the list of
 * the user's art (to say which saved images were deleted since). There is no
 * AI anywhere on this path, and nothing is regenerated: a damaged or missing
 * scene is reported, not filled in.
 */
export type LoadedReplay =
  | { ok: true; recording: Recording; problems: string[]; missingAssets: number }
  | { ok: false; error: string };

export async function loadReplay(repo: DataRepository, id: string): Promise<LoadedReplay | null> {
  const stored = await repo.getRecording(id);
  if (!stored) return null;
  try {
    const { recording, problems } = parseRecording(stored);
    const missingAssets = await countMissingAssets(repo, recording).catch(() => 0);
    if (missingAssets) {
      problems.push(
        `${missingAssets} image${missingAssets === 1 ? " used in this recording was" : "s used in this recording were"} deleted from your library. Those spots show the backdrop or a name plate instead.`,
      );
    }
    return { ok: true, recording, problems, missingAssets };
  } catch (err) {
    if (err instanceof RecordingUnreadableError) return { ok: false, error: err.message };
    throw err;
  }
}

async function countMissingAssets(repo: DataRepository, rec: Recording): Promise<number> {
  const used = recordingAssetIds(rec.frames);
  const castIds = rec.header.cast.map((c) => c.characterId);
  const [images, backgrounds, illustrations] = await Promise.all([
    used.images.size ? repo.listAllCharacterImages(castIds) : Promise.resolve({} as Awaited<ReturnType<DataRepository["listAllCharacterImages"]>>),
    used.backgrounds.size ? repo.listLibraryAssets("background") : Promise.resolve([]),
    used.illustrations.size ? repo.listLibraryAssets("illustration") : Promise.resolve([]),
  ]);
  const haveImages = new Set(Object.values(images).flat().map((i) => i.id));
  const haveBg = new Set(backgrounds.map((b) => b.id));
  const haveIll = new Set(illustrations.map((i) => i.id));
  let missing = 0;
  for (const i of used.images) if (!haveImages.has(i)) missing++;
  for (const b of used.backgrounds) if (!haveBg.has(b)) missing++;
  for (const i of used.illustrations) if (!haveIll.has(i)) missing++;
  return missing;
}
