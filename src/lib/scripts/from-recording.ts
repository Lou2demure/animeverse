import type { RecordedFrame, RecordingHeader } from "@/lib/replay/format";
import {
  DEFAULT_PLAYER_NAME,
  MAX_BLOCK_TEXT,
  MAX_BLOCKS,
  MAX_SCENES,
  type BackgroundRef,
  type OnScreenCharacter,
  type ScriptBlock,
  type ScriptContent,
  type ScriptInput,
  type ScriptScene,
} from "./format";

/**
 * Turns an old AI playthrough into an ordinary script, so it can be edited
 * and played like any other story. Only copies: the saved lines, in order,
 * with the art and scenery each one was shown with. The playthrough itself is
 * not touched, and no AI is involved.
 *
 *  - one scene per chapter
 *  - decisions become the player's line that was chosen
 *  - thoughts and one-off speakers without a character page become
 *    "(thought)" lines and narration, since blocks need a real character
 *  - an ending's epilogue becomes the closing narration
 */
export function scriptFromRecording(input: {
  title: string;
  header: RecordingHeader;
  frames: RecordedFrame[];
  /** Ids that still exist, so the copy never starts out with broken references. */
  known: { locations: Set<string>; backgrounds: Set<string>; illustrations: Set<string>; characters: Set<string>; images: Set<string> };
}): ScriptInput {
  const { header, frames, known } = input;
  const id = () => crypto.randomUUID();
  const names: Record<string, string> = Object.fromEntries(header.cast.map((c) => [c.characterId, c.name.slice(0, 80)]));
  const scenes: ScriptScene[] = [];
  let chapter: number | null | undefined;
  let lastBackground = "";
  let lastStage = "";
  let total = 0;

  for (const frame of frames) {
    const no = frame.chapter?.index ?? null;
    if (!scenes.length || (no !== chapter && scenes.length < MAX_SCENES)) {
      const title = frame.chapter?.title.trim();
      scenes.push({ id: id(), name: (title || (no ? `Chapter ${no}` : `Scene ${scenes.length + 1}`)).slice(0, 80), blocks: [] });
      lastStage = ""; // each scene starts with an empty stage
    }
    chapter = no;
    const scene = scenes.at(-1)!;

    const blocks: ScriptBlock[] = [];
    const add = (b: Omit<ScriptBlock, "id" | "text">, text: string) => {
      for (const part of splitText(text)) blocks.push({ id: id(), ...b, text: part });
    };
    for (const line of frame.lines) {
      const text = line.content.trim();
      if (!text || line.kind === "system") continue; // "Ren arrived" notes were never shown on stage
      const speaker = line.speakerId && known.characters.has(line.speakerId) ? line.speakerId : null;
      const saved = line.sprite?.image?.id;
      const imageId = saved && known.images.has(saved) ? saved : undefined;
      if (line.kind === "narration") add({ type: "narration" }, text);
      else if (line.kind === "player") add({ type: "player" }, text);
      else if (speaker) {
        add(
          { type: "dialogue", characterId: speaker, ...(imageId ? { imageId } : {}), ...(line.voiceClipId && isUuid(line.voiceClipId) ? { voiceClipId: line.voiceClipId } : {}) },
          line.kind === "thought" ? `(${text})` : text,
        );
      } else if (line.kind === "thought") add({ type: "player" }, `(${text})`);
      else add({ type: "narration" }, line.speakerName ? `${line.speakerName}: “${text}”` : text);
    }
    if (frame.ending) {
      if (frame.ending.epilogue.trim()) add({ type: "narration" }, frame.ending.epilogue.trim());
    }
    if (!blocks.length) continue;

    const first = blocks[0];
    const bg = backgroundOf(frame, known);
    if (bg && `${bg.kind}:${bg.id}` !== lastBackground) {
      lastBackground = `${bg.kind}:${bg.id}`;
      if (scene.blocks.length) first.background = bg;
      else scene.background = bg;
    }
    const onScreen: OnScreenCharacter[] = frame.stage.characters
      .filter((c) => known.characters.has(c.characterId))
      .slice(0, 4)
      .map((c) => ({ characterId: c.characterId, position: c.position, ...(c.image && known.images.has(c.image.id) ? { imageId: c.image.id } : {}) }));
    const stage = JSON.stringify(onScreen);
    if (stage !== lastStage) {
      if (onScreen.length || lastStage) first.onScreen = onScreen;
      lastStage = stage;
    }
    if (frame.stage.illustration && known.illustrations.has(frame.stage.illustration.id)) first.illustrationId = frame.stage.illustration.id;

    const room = MAX_BLOCKS - total;
    scene.blocks.push(...blocks.slice(0, room));
    total += Math.min(room, blocks.length);
    if (total >= MAX_BLOCKS) break;
  }

  const content: ScriptContent = { scenes: scenes.length ? scenes : [{ id: id(), name: "Scene 1", blocks: [] }], names };
  return {
    title: input.title.slice(0, 120),
    description: "",
    playerName: header.protagonistName.trim().slice(0, 40) || DEFAULT_PLAYER_NAME,
    content,
  };
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

function backgroundOf(frame: RecordedFrame, known: { locations: Set<string>; backgrounds: Set<string> }): BackgroundRef | null {
  const { locationId, background } = frame.stage;
  if (locationId && known.locations.has(locationId)) return { kind: "location", id: locationId };
  if (background.id && known.backgrounds.has(background.id)) return { kind: "background", id: background.id };
  return null;
}

/** Cuts text that is too long for one block at the end of a paragraph, sentence or word. */
export function splitText(text: string, max = MAX_BLOCK_TEXT): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const at = Math.max(head.lastIndexOf("\n"), ...[". ", "! ", "? ", "… ", "。"].map((p) => head.lastIndexOf(p) + 1));
    const cut = at > max / 3 ? at : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}
