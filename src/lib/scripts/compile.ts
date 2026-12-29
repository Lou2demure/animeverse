import { EMPTY_SCENE_AUDIO_CATALOG, NO_SCENE_AUDIO, resolveAudio, resolveSceneAudio, type DialogueAudio, type ResolvedSceneAudio } from "@/lib/audio/schemas";
import type { CatalogImage, VisualCatalog } from "@/lib/visuals/catalog";
import { placeExactly, placeSprite, PLAYER_NAME_COLOR, type DialogueTheme } from "@/lib/visuals/display";
import { DEFAULT_LAYOUT, MAX_ON_STAGE, pickCharacterImage, POSITION_X, STAGE_POSITIONS, type ResolvedStage, type StagePicture, type StagePosition } from "@/lib/visuals/resolve";
import { stackOf } from "./arrange";
import type { BackgroundRef, BlockAudioKind, Picture, Placement, ScriptContent, ScriptPosition } from "./format";

/**
 * Turns a script into what the visual novel player shows: for every block,
 * the line, the full stage (background, characters, illustration) and the
 * sound. The player and the editor's previews both use this, so a preview is
 * exactly what plays. Pure and deterministic: no AI, no network, no writes.
 *
 * Rules (the editor explains the same ones in plain words):
 *  - The background stays until a scene or a block changes it, across scenes.
 *    A story with none chosen starts at the scenario's default location.
 *  - A scene's own music and sounds win over those of the place it is set in,
 *    and carry on until another scene or place brings its own.
 *  - Characters appear when they first speak and stay until the scene ends. A
 *    block can also set exactly who is on screen.
 *  - A line shows the image chosen for it, or the character's default image.
 *    Everyone else keeps the last image they had.
 *  - At most four characters fit; whoever has been silent longest steps out.
 *  - A character stands where the creator dragged them in this scene (or, from
 *    a block on, where that block moves them), whatever image they show. In a
 *    scene where they weren't moved they stand at their default place.
 *  - A character taken off the screen stays away until the scene ends or a
 *    block puts them back, even when they speak.
 *  - What is in front of what follows the scene's layers. Without any, the
 *    speaker is in front of the others and illustrations are in front of all.
 *  - Illustrations placed on the scene show for the whole scene, from a block
 *    on, or with one block, as the creator chose.
 *  - Blocks with no text aren't shown, but their background and characters
 *    still take effect.
 *  - A block's own uploaded audio (a recording or a short clip) plays with
 *    it.
 *  - Anything deleted since falls back (default image, previous background,
 *    no sprite) and is listed in `problems`. The story always plays.
 */
export type CompiledLine = {
  kind: "dialogue" | "narration" | "player";
  speakerId: string | null;
  speakerName: string | null;
  content: string;
  expression: string | null;
};

export type CompiledBlock = {
  blockId: string;
  sceneId: string;
  sceneIndex: number;
  line: CompiledLine;
  stage: ResolvedStage;
  look: { nameColor: string | undefined; theme: DialogueTheme | null };
  audio: ResolvedSceneAudio;
  audioKey: string;
  /** The block's own recording or voice clip (null: none, or its file was deleted). */
  blockAudio: (DialogueAudio & { kind: BlockAudioKind }) | null;
  /** Characters who were taken off the screen earlier in the scene (or here) and could come back. */
  away: { characterId: string; name: string }[];
  /** False for blocks with no text yet: the player skips them. */
  shown: boolean;
};

export type ScriptProblem = { sceneId: string; blockId: string | null; message: string };

export type CompiledScript = {
  /** Every block, including empty ones (for previews in the editor). */
  blocks: CompiledBlock[];
  /** What the player shows, in order. */
  lines: CompiledBlock[];
  problems: ScriptProblem[];
};

type OnStage = { characterId: string; image: CatalogImage | null; position: StagePosition | null; lastActive: number };

/** The image a character has when none is chosen: their main image, or the closest thing to a neutral one. */
export function defaultImage(images: CatalogImage[]): CatalogImage | null {
  return images.find((i) => i.isPrimary) ?? pickCharacterImage(images, { expression: null, pose: null, outfit: null }).image;
}

export function defaultLocationRef(catalog: VisualCatalog): BackgroundRef | null {
  const l = catalog.locations.find((x) => x.isDefault) ?? catalog.locations[0];
  return l ? { kind: "location", id: l.id } : null;
}

type Scenery = { locationId: string | null; locationName: string | null; background: ResolvedStage["background"]; audio: ResolvedSceneAudio; key: string };

export function resolveScenery(ref: BackgroundRef, catalog: VisualCatalog): Scenery | null {
  if (ref.kind === "location") {
    const l = catalog.locations.find((x) => x.id === ref.id);
    if (!l) return null;
    const bg = l.backgroundId ? catalog.backgrounds.find((b) => b.id === l.backgroundId) : undefined;
    return {
      locationId: l.id,
      locationName: l.name,
      background: bg ? { id: bg.id, name: bg.name, src: bg.src, fallback: "none" } : { id: null, name: null, src: null, fallback: "gradient" },
      audio: resolveSceneAudio(catalog.audio, l.id),
      key: l.id,
    };
  }
  const bg = catalog.backgrounds.find((b) => b.id === ref.id);
  if (!bg) return null;
  // Not a scenario location: no title card, no music of its own.
  return { locationId: null, locationName: null, background: { id: bg.id, name: bg.name, src: bg.src, fallback: "none" }, audio: NO_SCENE_AUDIO, key: `bg:${bg.id}` };
}

/** Uploaded dialogue audio by id: the files a script's blocks point at. */
export type DialogueAudioMap = Record<string, DialogueAudio>;

export function compileScript(content: ScriptContent, catalog: VisualCatalog, playerName: string, dialogueAudio: DialogueAudioMap = {}): CompiledScript {
  const characters = new Map(catalog.characters.map((c) => [c.id, c]));
  const illustrations = new Map(catalog.illustrations.map((i) => [i.id, i]));
  const problems: ScriptProblem[] = [];
  const blocks: CompiledBlock[] = [];
  const storyTheme = content.theme ?? catalog.theme;

  const start = defaultLocationRef(catalog);
  let scenery: Scenery = (start && resolveScenery(start, catalog)) ?? {
    locationId: null,
    locationName: null,
    background: { id: null, name: null, src: null, fallback: "gradient" },
    audio: NO_SCENE_AUDIO,
    key: "none",
  };
  let music: ResolvedSceneAudio["music"] = scenery.audio.music;
  /** The scene being compiled has its own music and sounds. */
  let ownAudio = false;
  const moveTo = (ref: BackgroundRef, sceneId: string, blockId: string | null) => {
    const next = resolveScenery(ref, catalog);
    if (!next) {
      problems.push({ sceneId, blockId, message: `The ${ref.kind === "location" ? "location" : "background"} chosen here was deleted. The previous background stays.` });
      return;
    }
    // A plain background has no sound of its own, so it doesn't end the sound this scene chose.
    scenery = blockId && ownAudio && ref.kind === "background" ? { ...next, audio: scenery.audio, key: scenery.key } : next;
    // "Keep playing" means whatever played before, so jumping into the middle sounds right too.
    if (next.audio.music.mode !== "keep") music = next.audio.music;
  };

  content.scenes.forEach((scene, sceneIndex) => {
    ownAudio = !!scene.audio;
    if (scene.background) moveTo(scene.background, scene.id, null);
    if (scene.audio) {
      const audio = resolveAudio(catalog.audio ?? EMPTY_SCENE_AUDIO_CATALOG, scene.audio);
      scenery = { ...scenery, audio, key: `scene:${scene.id}` };
      if (audio.music.mode !== "keep") music = audio.music;
    }
    let onStage: OnStage[] = [];
    const layout = new Map<string, Placement>(Object.entries(scene.layout ?? {}));
    const placePictures = (list: Picture[] | undefined, blockId: string | null) =>
      (list ?? []).flatMap((p): StagePicture[] => {
        const owner = p.characterId ? characters.get(p.characterId) : undefined;
        const copied = owner?.images.find((i) => i.id === p.illustrationId);
        const ill = p.characterId ? (owner && copied ? { id: copied.id, name: `${owner.name} (copy)`, src: copied.src } : undefined) : illustrations.get(p.illustrationId);
        if (!ill) {
          problems.push({ sceneId: scene.id, blockId, message: "An illustration placed on the scene was deleted, so it isn't shown." });
          return [];
        }
        return [{ id: p.id, illustrationId: ill.id, name: ill.name, src: ill.src, x: p.x, y: p.y, height: p.height, ratio: p.ratio ?? null, ...(p.rotation ? { rotation: p.rotation } : {}), behind: !!p.behind }];
      });
    const away = new Set<string>();
    const staying = placePictures(scene.pictures, null);

    for (const [i, block] of scene.blocks.entries()) {
      const problem = (message: string) => problems.push({ sceneId: scene.id, blockId: block.id, message });
      if (block.background) moveTo(block.background, scene.id, block.id);

      const imageFor = (characterId: string, imageId: string | undefined): CatalogImage | null => {
        const images = characters.get(characterId)?.images ?? [];
        if (!imageId) return defaultImage(images);
        const img = images.find((x) => x.id === imageId);
        if (!img) problem(`The image chosen for ${characters.get(characterId)?.name ?? "a character"} was deleted. Their default image is shown.`);
        return img ?? defaultImage(images);
      };

      if (block.onScreen) {
        onStage = [];
        for (const c of block.onScreen) {
          if (onStage.some((o) => o.characterId === c.characterId)) continue;
          away.delete(c.characterId);
          if (!characters.has(c.characterId)) {
            problem(`${content.names[c.characterId] ?? "A character"} was deleted, so they aren't shown on screen.`);
            continue;
          }
          onStage.push({ characterId: c.characterId, image: imageFor(c.characterId, c.imageId), position: c.position ?? null, lastActive: i });
        }
      }

      for (const id of block.leaves ?? []) away.add(id);
      onStage = onStage.filter((o) => !away.has(o.characterId));

      const speaker = block.type === "dialogue" && block.characterId ? characters.get(block.characterId) : undefined;
      if (block.type === "dialogue") {
        if (!block.characterId) problem(block.speakerHint ? `Choose who says this line (the imported script says “${block.speakerHint}”).` : "Choose who says this line.");
        else if (!speaker) problem(`${content.names[block.characterId] ?? "The character who says this line"} was deleted. Choose another character, or the line plays without artwork.`);
      }
      if (speaker && !away.has(speaker.id)) {
        const here = onStage.find((o) => o.characterId === speaker.id);
        const placedNow = block.onScreen?.some((c) => c.characterId === speaker.id && c.imageId) ?? false;
        // The line's own image wins; an image set for them on this same block comes next; otherwise their default.
        if (here) {
          if (block.imageId || !placedNow) here.image = imageFor(speaker.id, block.imageId);
          here.lastActive = i;
        } else {
          onStage.push({ characterId: speaker.id, image: imageFor(speaker.id, block.imageId), position: null, lastActive: i });
          if (onStage.length > MAX_ON_STAGE) {
            const quietest = onStage.filter((o) => o.characterId !== speaker.id).reduce((a, b) => (b.lastActive < a.lastActive ? b : a));
            onStage = onStage.filter((o) => o !== quietest);
          }
        }
      }

      for (const [id, p] of Object.entries(block.layout ?? {})) layout.set(id, p);
      staying.push(...placePictures(block.pictures?.filter((p) => p.stays), block.id));
      const pictures = [...staying, ...placePictures(block.pictures?.filter((p) => !p.stays), block.id)];

      let illustration: ResolvedStage["illustration"] = null;
      if (block.illustrationId) {
        const ill = illustrations.get(block.illustrationId);
        if (ill) illustration = { id: ill.id, name: ill.name, src: ill.src };
        else problem("The illustration chosen here was deleted.");
      }

      let blockAudio: CompiledBlock["blockAudio"] = null;
      if (block.audio) {
        const file = dialogueAudio[block.audio.assetId];
        if (file) blockAudio = { ...file, kind: block.audio.kind };
        else problem("The audio attached here is no longer available. The line plays without it.");
      }

      const location = scenery.locationId ? catalog.locations.find((l) => l.id === scenery.locationId) : undefined;
      const positions = layOut(onStage);
      const stack = stackOf(
        scene.layers,
        pictures.filter((p) => p.behind).map((p) => p.id),
        onStage.map((o) => o.characterId),
        speaker?.id ?? null,
        pictures.filter((p) => !p.behind).map((p) => p.id),
      );
      const layerOf = new Map(stack.map((id, k) => [id, k + 1]));
      const expression = speaker ? (onStage.find((o) => o.characterId === speaker.id)?.image?.expression ?? null) : null;
      const kind = block.type;
      blocks.push({
        blockId: block.id,
        sceneId: scene.id,
        sceneIndex,
        line: {
          kind,
          speakerId: kind === "dialogue" ? (block.characterId ?? null) : null,
          speakerName: kind === "player" ? playerName : kind === "dialogue" ? (speaker?.name ?? (block.characterId ? (content.names[block.characterId] ?? null) : null)) : null,
          content: block.text.trim(),
          expression,
        },
        stage: {
          locationId: scenery.locationId,
          locationName: scenery.locationName,
          background: scenery.background,
          characters: onStage.map((o, k) => {
            const ch = characters.get(o.characterId)!;
            const placed = layout.get(ch.id);
            return {
              characterId: o.characterId,
              name: ch.name,
              position: positions[k],
              image: o.image,
              requested: { expression: null, pose: null, outfit: null },
              match: o.image ? "exact" : "none",
              placement: placed ? placeExactly(placed) : placeSprite(ch.display, location?.characterDisplay[ch.id], POSITION_X[positions[k]]),
              nameColor: ch.nameColor,
              theme: ch.display.theme,
              layer: layerOf.get(ch.id),
            };
          }),
          illustration,
          ...(pictures.length ? { pictures: pictures.map((p) => ({ ...p, layer: layerOf.get(p.id) })) } : {}),
          warnings: [],
        },
        look:
          kind === "player"
            ? { nameColor: PLAYER_NAME_COLOR, theme: storyTheme }
            : speaker
              ? { nameColor: speaker.nameColor, theme: speaker.display.theme ?? storyTheme }
              : { nameColor: undefined, theme: storyTheme },
        audio: scenery.audio.music.mode === "keep" ? { ...scenery.audio, music } : scenery.audio,
        audioKey: scenery.key,
        away: [...away].flatMap((id) => (characters.has(id) ? [{ characterId: id, name: characters.get(id)!.name }] : [])),
        blockAudio,
        shown: block.text.trim().length > 0,
      });
    }
  });

  return { blocks, lines: blocks.filter((b) => b.shown), problems };
}

/** Chosen positions first, then the automatic layout for everyone else. */
function layOut(onStage: OnStage[]): StagePosition[] {
  const out: (StagePosition | null)[] = onStage.map(() => null);
  const taken = new Set<StagePosition>();
  onStage.forEach((o, i) => {
    if (o.position && !taken.has(o.position)) {
      out[i] = o.position;
      taken.add(o.position);
    }
  });
  const layout = DEFAULT_LAYOUT[onStage.length] ?? [];
  onStage.forEach((_, i) => {
    if (out[i]) return;
    const p = (layout[i] && !taken.has(layout[i]) ? layout[i] : undefined) ?? layout.find((x) => !taken.has(x)) ?? STAGE_POSITIONS.find((x) => !taken.has(x))!;
    out[i] = p;
    taken.add(p);
  });
  return out as StagePosition[];
}

/** The line to start from for a saved place, or for a block picked in the editor (the next one shown if it is empty). */
export function lineIndexOf(compiled: CompiledScript, blockId: string | null | undefined): number {
  if (!blockId) return 0;
  const direct = compiled.lines.findIndex((l) => l.blockId === blockId);
  if (direct >= 0) return direct;
  const at = compiled.blocks.findIndex((b) => b.blockId === blockId);
  if (at < 0) return 0;
  const next = compiled.blocks.slice(at).find((b) => b.shown);
  return next ? compiled.lines.indexOf(next) : Math.max(0, compiled.lines.length - 1);
}

/** Where to open a story: the saved place, unless it was finished or its block is gone. */
export function resumeIndex(compiled: CompiledScript, position: ScriptPosition | null): number {
  if (!position || position.finished) return 0;
  return compiled.blocks.some((b) => b.blockId === position.blockId) ? lineIndexOf(compiled, position.blockId) : 0;
}
