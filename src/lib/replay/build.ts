import type { StoryState, TurnDelta } from "@/lib/story/types";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { resolveStage, type VisualInstruction } from "@/lib/visuals/resolve";
import { resolveSceneAudio } from "@/lib/audio/schemas";
import { toRecordedStage, type RecordedFrame, type RecordedLine, type RecordingHeader } from "./format";

/**
 * Turns saved story state into recording frames. Pure: it only reads what is
 * already saved (the turn's lines, its stage and the art that stage resolved
 * to). Used right after each AI turn, and to fill in scenes that were played
 * before recording existed (or that a branch inherited).
 */
export function buildFrame(
  state: StoryState,
  turn: number,
  catalog: VisualCatalog,
  opts: { stage: VisualInstruction | null; locationId: string | null; delta?: TurnDelta; recordedAt: string | null },
): RecordedFrame {
  const base: VisualInstruction = opts.stage ?? { characters: [] };
  const resolved = resolveStage(base, catalog, { currentLocationId: opts.locationId });
  const messages = state.messages.filter((m) => m.turn === turn).sort((a, b) => a.seq - b.seq);
  const nameOf = (id: string) => state.snapshot.cast.find((c) => c.characterId === id)?.name ?? "Someone";

  const lines: RecordedLine[] = messages.map((m) => {
    let sprite: RecordedLine["sprite"] = null;
    if (m.speakerId && m.expression && base.characters.some((c) => c.character === m.speakerId)) {
      // Exactly what the play screen shows for this line: the saved stage with the speaker's expression.
      const withExpr = resolveStage(
        { ...base, characters: base.characters.map((c) => (c.character === m.speakerId ? { ...c, expression: m.expression } : c)) },
        catalog,
        { currentLocationId: opts.locationId },
      );
      const ch = withExpr.characters.find((c) => c.characterId === m.speakerId);
      if (ch) sprite = { characterId: ch.characterId, image: ch.image ? structuredClone(ch.image) : null, match: ch.match };
    }
    return {
      kind: m.kind,
      speakerId: m.speakerId,
      speakerName: m.speakerName,
      content: m.content,
      expression: m.expression,
      sprite,
      seq: m.seq,
      ...(m.voiceClipId ? { voiceClipId: m.voiceClipId } : {}),
    };
  });

  const chapter = [...state.chapters].reverse().find((c) => c.startedTurn <= turn) ?? null;
  const closed = state.chapters.find((c, i) => c.status === "completed" && state.chapters[i + 1]?.startedTurn === turn + 1);
  const d = opts.delta;
  const playerLine = messages.find((m) => m.kind === "player");
  const ending = state.session.ending && state.session.ending.turn === turn ? state.session.ending : (d?.ending ?? null);
  const event = d ? d.event : (state.events.find((e) => e.turn === turn) ?? null);

  return {
    turn,
    recordedAt: opts.recordedAt,
    chapter: chapter ? { index: chapter.index, title: chapter.title } : null,
    player: d?.playerInput
      ? { text: d.playerInput.text, wasFreeText: d.playerInput.wasFreeText, offeredChoices: d.playerInput.offeredChoices }
      : playerLine
        ? { text: playerLine.content, wasFreeText: false, offeredChoices: [] }
        : null,
    stage: toRecordedStage(resolved),
    lines,
    changes: {
      relationships: (d?.relationshipChanges ?? []).map((r) => ({ ...r, name: nameOf(r.characterId) })),
      npcRelationships: (d?.npcRelationshipChanges ?? []).map((r) => ({ ...r, fromName: nameOf(r.fromId), toName: nameOf(r.toId) })),
      event: event ? { title: event.title, description: event.description, importance: event.importance } : null,
      flags: d?.flags ?? [],
      movements: (d?.movements ?? []).map((m) => ({ ...m, name: nameOf(m.characterId) })),
      chapterEnd: d ? d.chapterEnd : closed ? { title: closed.title, summary: closed.summary } : null,
    },
    ending: ending ? { title: ending.title, kind: ending.kind, epilogue: ending.epilogue } : null,
    // Only when the catalog has scene audio loaded (the recorder always loads it).
    ...(catalog.audio ? { audio: resolveSceneAudio(catalog.audio, resolved.locationId) } : {}),
  };
}

/** Title page of a recording: names, colours and theme as they were, so later edits don't change the replay. */
export function buildHeader(state: StoryState, catalog: VisualCatalog, frames: RecordedFrame[] = []): RecordingHeader {
  const styles = new Map(catalog.characters.map((c) => [c.id, c]));
  const cover =
    frames.find((f) => f.stage.illustration)?.stage.illustration?.src ??
    frames.find((f) => f.stage.background.src)?.stage.background.src ??
    catalog.characters.flatMap((c) => c.images).find((i) => i.isPrimary)?.src ??
    null;
  return {
    title: state.session.title,
    scenarioId: state.session.scenarioId,
    scenarioTitle: state.snapshot.title,
    protagonistName: state.snapshot.protagonist.name || "You",
    cast: state.snapshot.cast.map((c) => ({
      characterId: c.characterId,
      name: c.name,
      role: c.role,
      nameColor: styles.get(c.characterId)?.nameColor ?? "#d6457f",
      theme: styles.get(c.characterId)?.display.theme ?? null,
    })),
    theme: catalog.theme,
    cover,
  };
}
