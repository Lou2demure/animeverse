import type { StoryState } from "@/lib/story/types";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { resolveStage, type VisualInstruction } from "@/lib/visuals/resolve";
import { resolveSceneAudio } from "@/lib/audio/schemas";
import type { LegacyFrame, LegacyHeader, LegacyLine } from "./legacy-format";

/**
 * Turns the saved state of an old AI story into scenes to read. Pure: it only
 * uses what is already saved (the turn's lines, its stage and the art that
 * stage resolves to).
 */
export function buildFrame(
  state: StoryState,
  turn: number,
  catalog: VisualCatalog,
  opts: { stage: VisualInstruction | null; locationId: string | null },
): LegacyFrame {
  const base: VisualInstruction = opts.stage ?? { characters: [] };
  const resolved = resolveStage(base, catalog, { currentLocationId: opts.locationId });
  const messages = state.messages.filter((m) => m.turn === turn).sort((a, b) => a.seq - b.seq);

  const lines: LegacyLine[] = messages.map((m) => {
    let sprite: LegacyLine["sprite"] = null;
    if (m.speakerId && m.expression && base.characters.some((c) => c.character === m.speakerId)) {
      // Exactly what the play screen shows for this line: the saved stage with the speaker's expression.
      const withExpr = resolveStage(
        { ...base, characters: base.characters.map((c) => (c.character === m.speakerId ? { ...c, expression: m.expression } : c)) },
        catalog,
        { currentLocationId: opts.locationId },
      );
      const ch = withExpr.characters.find((c) => c.characterId === m.speakerId);
      if (ch) sprite = { characterId: ch.characterId, image: ch.image, match: ch.match };
    }
    return {
      kind: m.kind,
      speakerId: m.speakerId,
      speakerName: m.speakerName,
      content: m.content,
      expression: m.expression,
      sprite,
      ...(m.voiceClipId ? { voiceClipId: m.voiceClipId } : {}),
    };
  });

  const chapter = [...state.chapters].reverse().find((c) => c.startedTurn <= turn) ?? null;
  const closed = state.chapters.find((c, i) => c.status === "completed" && state.chapters[i + 1]?.startedTurn === turn + 1);
  const ending = state.session.ending && state.session.ending.turn === turn ? state.session.ending : null;

  return {
    turn,
    chapter: chapter ? { index: chapter.index, title: chapter.title } : null,
    stage: resolved,
    lines,
    chapterEnd: closed ? { title: closed.title, summary: closed.summary } : null,
    ending: ending ? { title: ending.title, kind: ending.kind, epilogue: ending.epilogue } : null,
    // Only when the catalog has scene audio loaded.
    ...(catalog.audio ? { audio: resolveSceneAudio(catalog.audio, resolved.locationId) } : {}),
  };
}

/** Names, colours and theme for reading the story. */
export function buildHeader(state: StoryState, catalog: VisualCatalog): LegacyHeader {
  const styles = new Map(catalog.characters.map((c) => [c.id, c]));
  return {
    protagonistName: state.snapshot.protagonist.name || "You",
    cast: state.snapshot.cast.map((c) => ({
      characterId: c.characterId,
      name: c.name,
      nameColor: styles.get(c.characterId)?.nameColor ?? "#d6457f",
      theme: styles.get(c.characterId)?.display.theme ?? null,
    })),
    theme: catalog.theme,
  };
}
