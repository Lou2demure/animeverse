import { toAssetKey } from "@/lib/data/asset-schemas";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import { resolveStage, type VisualInstruction } from "@/lib/visuals/resolve";
import type { TurnOutput } from "./narrate";
import { keywordsOf } from "./memory";
import { clampDimension, currentChapter, emptyValues, ENDING_KINDS, MIN_CHAPTER_TURNS, MIN_ENDING_TURNS, RELATIONSHIP_DIMENSIONS, type RelationshipDimension, type StoryState, type TurnDelta } from "./types";

/**
 * Turns the model's proposal into a safe, id-based delta. Every reference is
 * checked against the current state and catalog; numbers are clamped; text is
 * trimmed. Anything invalid is dropped (and reported in `warnings`), never
 * saved. This is the only path from model output to the database.
 */
export const MAX_RELATIONSHIP_STEP = 15;
const FLAG_KEY = /^[a-z0-9_.:-]{1,80}$/;

export function validateTurn(
  out: TurnOutput,
  ctx: {
    state: StoryState;
    catalog: VisualCatalog;
    playerInput: TurnDelta["playerInput"];
  },
): { delta: TurnDelta; warnings: string[] } {
  const { state, catalog } = ctx;
  const warnings: string[] = [];
  const turn = state.session.turn + 1;
  const castIds = new Set(state.snapshot.cast.map((c) => c.characterId));
  const nameOf = new Map(state.snapshot.cast.map((c) => [c.characterId, c.name]));
  const protagonist = state.snapshot.protagonist.name.trim().toLowerCase();

  /** Ref (C1), id or exact name → cast character id. */
  const charId = (key: string | null | undefined): string | null => {
    if (!key) return null;
    const k = key.trim();
    const hit =
      catalog.characters.find((c) => c.ref === k.toUpperCase() || c.id === k) ??
      catalog.characters.find((c) => c.name.toLowerCase() === k.toLowerCase());
    if (hit && castIds.has(hit.id)) return hit.id;
    const byName = state.snapshot.cast.find((c) => c.name.toLowerCase() === k.toLowerCase());
    return byName?.characterId ?? null;
  };
  const text = (v: string, max: number) => v.replace(/\s+\n/g, "\n").trim().slice(0, max);

  // ---- beats ---------------------------------------------------------------
  const beats: TurnDelta["beats"] = [];
  for (const b of out.beats.slice(0, 12)) {
    const content = text(b.text, 1500);
    if (!content) continue;
    if (b.kind === "narration") {
      beats.push({ kind: "narration", speakerId: null, speakerName: null, content, expression: null });
      continue;
    }
    if (b.speaker && b.speaker.trim().toLowerCase() === protagonist) {
      warnings.push("Dropped a line written for the protagonist.");
      continue;
    }
    const id = charId(b.speaker);
    if (!id) {
      warnings.push(`Unknown speaker "${b.speaker}" turned into narration.`);
      beats.push({ kind: "narration", speakerId: null, speakerName: null, content, expression: null });
      continue;
    }
    beats.push({ kind: b.kind, speakerId: id, speakerName: nameOf.get(id) ?? null, content, expression: b.expression ? toAssetKey(b.expression) || null : null });
  }
  if (!beats.length) beats.push({ kind: "narration", speakerId: null, speakerName: null, content: "A quiet moment passes.", expression: null });

  // ---- choices -------------------------------------------------------------
  const choices = [...new Set(out.choices.map((c) => text(c.text, 160)).filter(Boolean))].slice(0, 4);
  for (const fallback of ["Continue", "Wait and observe"]) if (choices.length < 2 && !choices.includes(fallback)) choices.push(fallback);

  // ---- presence & location -------------------------------------------------
  const wasPresent = new Map(state.characters.map((c) => [c.characterId, c.isPresent]));
  const presence = new Map(wasPresent);
  const reasons = new Map<string, string>();
  for (const k of out.state.entering ?? []) {
    const id = charId(k.character);
    if (!id) continue;
    presence.set(id, true);
    reasons.set(id, text(k.reason, 120));
  }
  const leaving = new Set<string>();
  for (const k of out.state.leaving ?? []) {
    const id = charId(k.character);
    if (!id) continue;
    leaving.add(id);
    reasons.set(id, text(k.reason, 120));
  }
  // Anyone speaking or shown on stage is present (unless they leave at the end of the turn).
  for (const b of beats) if (b.speakerId) presence.set(b.speakerId, true);

  const stageResult = resolveStage(
    {
      location: out.visual.location,
      background: out.visual.background,
      characters: out.visual.characters,
      illustration: out.visual.illustration,
    },
    catalog,
    { shownIllustrationIds: state.session.shownIllustrationIds, currentLocationId: state.session.locationId },
  );
  warnings.push(...stageResult.warnings);
  for (const c of stageResult.characters) if (castIds.has(c.characterId)) presence.set(c.characterId, true);
  for (const id of leaving) presence.set(id, false);
  // Arrivals and departures are shown as short system lines: arrivals first, departures last.
  const movements: TurnDelta["movements"] = [];
  for (const [id, now] of presence) {
    if (now === (wasPresent.get(id) ?? false)) continue;
    movements.push({ characterId: id, entered: now, reason: reasons.get(id) ?? "" });
  }
  const line = (m: TurnDelta["movements"][number]) => ({
    kind: "system" as const,
    speakerId: m.characterId,
    speakerName: nameOf.get(m.characterId) ?? null,
    content: `${nameOf.get(m.characterId) ?? "Someone"} ${m.entered ? "arrives" : "leaves"}${m.reason ? `: ${m.reason}` : "."}`,
    expression: null,
  });
  if (state.session.turn > 0) {
    beats.unshift(...movements.filter((m) => m.entered).map(line));
    beats.push(...movements.filter((m) => !m.entered).map(line));
  }
  const locationId = stageResult.locationId ?? state.session.locationId;

  // Store the instruction with real ids so a reload re-resolves the same stage
  // even if the catalog's short refs shift.
  const stage: VisualInstruction = {
    location: locationId,
    background: stageResult.background.fallback === "none" && !catalog.locations.find((l) => l.id === locationId)?.backgroundId ? stageResult.background.id : null,
    characters: stageResult.characters.filter((c) => !leaving.has(c.characterId)).map((c) => ({
      character: c.characterId,
      position: c.position,
      expression: c.requested.expression,
      pose: c.requested.pose,
      outfit: c.requested.outfit,
    })),
    // Shown with this turn; play-once is enforced via shownIllustrationIds.
    illustration: stageResult.illustration?.id ?? null,
  };

  // ---- relationships -------------------------------------------------------
  const sums = new Map<string, number>();
  const relationshipChanges: TurnDelta["relationshipChanges"] = [];
  for (const r of out.state.relationshipChanges.slice(0, 16)) {
    const id = charId(r.character);
    if (!id || !RELATIONSHIP_DIMENSIONS.includes(r.dimension)) {
      warnings.push(`Ignored a relationship change for "${r.character}".`);
      continue;
    }
    const key = `${id}:${r.dimension}`;
    const already = sums.get(key) ?? 0;
    const allowed = Math.max(-MAX_RELATIONSHIP_STEP - already, Math.min(MAX_RELATIONSHIP_STEP - already, Math.round(r.amount)));
    if (allowed === 0) continue;
    sums.set(key, already + allowed);
    relationshipChanges.push({ characterId: id, dimension: r.dimension as RelationshipDimension, amount: allowed, reason: text(r.reason, 300) || "Unspecified" });
  }

  const npcRelationshipChanges: TurnDelta["npcRelationshipChanges"] = [];
  for (const r of (out.state.npcRelationshipChanges ?? []).slice(0, 8)) {
    const from = charId(r.from);
    const to = charId(r.to);
    if (!from || !to || from === to || !RELATIONSHIP_DIMENSIONS.includes(r.dimension)) {
      warnings.push(`Ignored a relationship change between "${r.from}" and "${r.to}".`);
      continue;
    }
    const key = `${from}>${to}:${r.dimension}`;
    const already = sums.get(key) ?? 0;
    const allowed = Math.max(-MAX_RELATIONSHIP_STEP - already, Math.min(MAX_RELATIONSHIP_STEP - already, Math.round(r.amount)));
    if (allowed === 0) continue;
    sums.set(key, already + allowed);
    npcRelationshipChanges.push({ fromId: from, toId: to, dimension: r.dimension as RelationshipDimension, amount: allowed, reason: text(r.reason, 300) || "Unspecified" });
  }

  // ---- knowledge -----------------------------------------------------------
  const knowledgeUpdates: TurnDelta["knowledgeUpdates"] = [];
  const recentEvents = state.events.slice(0, 8);
  for (const k of (out.state.knowledge ?? []).slice(0, 6)) {
    const characterId = charId(k.character);
    const ref = k.event.trim().toLowerCase();
    const eventId = ref === "new" ? null : (recentEvents[Number(/^e(\d+)$/.exec(ref)?.[1] ?? 0) - 1]?.id ?? undefined);
    if (!characterId || eventId === undefined || (eventId === null && !out.state.event) || !["told", "rumor", "deduced"].includes(k.how)) {
      warnings.push(`Ignored knowledge "${k.event}" for "${k.character}".`);
      continue;
    }
    const existing = eventId ? recentEvents.find((e) => e.id === eventId)?.knowledge?.find((x) => x.characterId === characterId) : undefined;
    if (existing?.how === "witnessed") continue; // seeing it beats hearing about it
    knowledgeUpdates.push({ eventId, characterId, how: k.how, believedVersion: k.believedVersion ? text(k.believedVersion, 300) || null : null });
  }

  // ---- memories, event, flags, consequences --------------------------------
  const memories: TurnDelta["memories"] = [];
  for (const m of out.state.memories.slice(0, 6)) {
    const content = text(m.content, 500);
    if (!content) continue;
    const id = m.character ? charId(m.character) : null;
    if (m.character && !id) {
      warnings.push(`Ignored a memory for unknown "${m.character}".`);
      continue;
    }
    memories.push({
      characterId: id,
      type: id ? m.type : "milestone",
      content,
      importance: Math.max(1, Math.min(10, Math.round(m.importance))),
      epistemic: m.epistemic,
      aboutProtagonist: m.aboutProtagonist,
      keywords: [...new Set([...m.keywords.map((k) => k.toLowerCase().trim()).filter((k) => k && k.length <= 40), ...keywordsOf(content)])].slice(0, 10),
    });
  }

  const event = out.state.event
    ? {
        title: text(out.state.event.title, 120) || "Event",
        description: text(out.state.event.description, 1000),
        importance: out.state.event.importance,
        witnessIds: [...new Set(out.state.event.witnesses.map(charId).filter((x): x is string => !!x))],
      }
    : null;

  const flags: TurnDelta["flags"] = [];
  for (const f of out.state.flags.slice(0, 8)) {
    const key = f.key.trim().toLowerCase().replace(/\s+/g, "_");
    if (!FLAG_KEY.test(key)) {
      warnings.push(`Ignored invalid flag "${f.key}".`);
      continue;
    }
    flags.push({ key, value: text(f.value, 200) });
  }

  const newConsequences = out.state.scheduleConsequences.slice(0, 3).flatMap((c) => {
    const description = text(c.description, 500);
    return description
      ? [{ description, triggerCondition: text(c.triggerCondition, 300), earliestTurn: turn + Math.max(1, Math.min(50, Math.round(c.afterTurns))) }]
      : [];
  });
  const pending = state.consequences.filter((c) => c.status === "pending");
  const firedConsequenceIds = [
    ...new Set(
      out.state.firedConsequences
        .map((ref) => pending[Number(/^Q(\d+)$/i.exec(ref.trim())?.[1] ?? 0) - 1])
        .filter((c): c is NonNullable<typeof c> => !!c && c.earliestTurn <= turn)
        .map((c) => c.id),
    ),
  ];

  const agendas = (out.state.agendas ?? []).flatMap((a) => {
    const id = charId(a.character);
    const goal = text(a.goal ?? "", 160);
    const whereabouts = text(a.whereabouts ?? "", 160);
    return id && (goal || whereabouts) ? [{ characterId: id, goal, whereabouts }] : [];
  });

  const moods = out.state.moods.flatMap((m) => {
    const id = charId(m.character);
    return id ? [{ characterId: id, mood: text(m.mood, 40) }] : [];
  });

  // ---- chapter --------------------------------------------------------------
  let chapterEnd: TurnDelta["chapterEnd"] = null;
  const ce = out.state.chapterEnd;
  if (ce && text(ce.title, 80)) {
    const chapter = currentChapter(state);
    if (turn - chapter.startedTurn + 1 < MIN_CHAPTER_TURNS) warnings.push("Chapter end ignored: the chapter has only just begun.");
    else chapterEnd = { title: text(ce.title, 80), summary: text(ce.summary ?? "", 1000) };
  }

  // ---- ending ---------------------------------------------------------------
  let ending: TurnDelta["ending"] = null;
  const en = out.state.ending;
  if (en && text(en.title, 80)) {
    if (turn < MIN_ENDING_TURNS) warnings.push("Ending ignored: too early in the story.");
    else if (!ENDING_KINDS.includes(en.kind)) warnings.push("Ending ignored: unknown kind.");
    else {
      ending = { title: text(en.title, 80), kind: en.kind, epilogue: text(en.epilogue ?? "", 2000) };
      chapterEnd = null;
    }
  }

  return {
    delta: {
      turn,
      playerInput: ctx.playerInput,
      beats,
      choices,
      stage,
      locationId,
      shownIllustrationId: stageResult.illustration?.id ?? null,
      presence: [...presence].map(([characterId, isPresent]) => ({ characterId, isPresent })),
      moods,
      movements,
      agendas,
      relationshipChanges,
      npcRelationshipChanges,
      knowledgeUpdates,
      memories,
      event,
      flags,
      newConsequences,
      firedConsequenceIds,
      summary: out.state.summary ? text(out.state.summary, 2000) : null,
      chapterEnd,
      ending,
      // Filled in by the engine (a separate, optional step), never by the storyteller.
      consolidation: null,
    },
    warnings,
  };
}

/** Applies a delta to in-memory state (demo store, and tests). Mirrors the SQL function. */
export function applyDeltaToState(state: StoryState, delta: TurnDelta, ids: () => string, now: string): StoryState {
  const s = structuredClone(state);
  let seq = (s.messages.at(-1)?.seq ?? 0) + 1;
  if (delta.playerInput) {
    s.messages.push({ seq: seq++, turn: delta.turn, kind: "player", speakerId: null, speakerName: s.snapshot.protagonist.name, content: delta.playerInput.text, expression: null });
  }
  for (const b of delta.beats) s.messages.push({ ...b, seq: seq++, turn: delta.turn });

  for (const p of delta.presence) {
    const c = s.characters.find((x) => x.characterId === p.characterId);
    if (c) c.isPresent = p.isPresent;
  }
  for (const a of delta.agendas ?? []) {
    const c = s.characters.find((x) => x.characterId === a.characterId);
    if (!c) continue;
    if (a.goal) c.goal = a.goal;
    if (a.whereabouts) c.whereabouts = a.whereabouts;
  }
  for (const m of delta.moods) {
    const c = s.characters.find((x) => x.characterId === m.characterId);
    if (c) c.mood = m.mood;
  }
  for (const r of delta.relationshipChanges) {
    const rel = s.relationships.find((x) => x.characterId === r.characterId);
    if (rel) rel[r.dimension] = clampDimension(r.dimension, rel[r.dimension] + r.amount);
  }
  s.npcRelationships ??= [];
  for (const r of delta.npcRelationshipChanges ?? []) {
    let rel = s.npcRelationships.find((x) => x.fromId === r.fromId && x.toId === r.toId);
    if (!rel) {
      const label = s.snapshot.npcRelationships.find((x) => x.fromCharacterId === r.fromId && x.toCharacterId === r.toId)?.label ?? "";
      rel = { fromId: r.fromId, toId: r.toId, label, ...emptyValues() };
      s.npcRelationships.push(rel);
    }
    rel[r.dimension] = clampDimension(r.dimension, rel[r.dimension] + r.amount);
  }
  for (const m of delta.memories) s.memories.push({ ...m, id: ids(), turn: delta.turn });
  if (delta.playerInput) {
    s.memories.push({
      id: ids(),
      characterId: null,
      type: "decision",
      content: `${s.snapshot.protagonist.name} ${delta.playerInput.wasFreeText ? "said/did" : "chose"}: ${delta.playerInput.text}`,
      importance: 3,
      epistemic: "witnessed",
      aboutProtagonist: true,
      keywords: keywordsOf(delta.playerInput.text),
      turn: delta.turn,
    });
  }
  let newEvent: StoryState["events"][number] | null = null;
  if (delta.event) {
    newEvent = {
      ...delta.event,
      id: ids(),
      turn: delta.turn,
      knowledge: delta.event.witnessIds.map((c) => ({ characterId: c, how: "witnessed" as const, believedVersion: null, turn: delta.turn })),
    };
    s.events.unshift(newEvent);
  }
  for (const k of delta.knowledgeUpdates ?? []) {
    const ev = k.eventId ? s.events.find((e) => e.id === k.eventId) : newEvent;
    if (!ev) continue;
    ev.knowledge ??= [];
    const cur = ev.knowledge.find((x) => x.characterId === k.characterId);
    if (cur?.how === "witnessed") continue;
    const entry = { characterId: k.characterId, how: k.how, believedVersion: k.believedVersion, turn: delta.turn };
    if (cur) Object.assign(cur, entry);
    else ev.knowledge.push(entry);
  }
  for (const f of delta.flags) s.flags[f.key] = f.value;
  for (const c of s.consequences) if (delta.firedConsequenceIds.includes(c.id)) c.status = "fired";
  for (const c of delta.newConsequences) s.consequences.push({ ...c, id: ids(), status: "pending" });

  s.session.turn = delta.turn;
  s.session.locationId = delta.locationId;
  s.session.stage = delta.stage;
  if (delta.shownIllustrationId) s.session.shownIllustrationIds = [...new Set([...s.session.shownIllustrationIds, delta.shownIllustrationId])];
  s.session.pendingChoices = delta.choices;
  if (delta.summary) s.session.runningSummary = delta.summary;
  if (delta.ending) {
    s.session.status = "completed";
    s.session.ending = { ...delta.ending, turn: delta.turn };
    s.session.pendingChoices = [];
    const ch = s.chapters.at(-1);
    if (ch) ch.status = "completed";
    s.memories.push({
      id: ids(),
      characterId: null,
      type: "milestone",
      content: endingMemory(delta.ending),
      importance: 10,
      epistemic: "witnessed",
      aboutProtagonist: true,
      keywords: [],
      turn: delta.turn,
    });
  }
  const merge = delta.consolidation;
  if (merge) {
    const ids_ = new Set(merge.memoryIds);
    for (const m of s.memories) if (ids_.has(m.id)) m.supersededAtTurn = delta.turn;
    s.memories.push({
      id: ids(),
      characterId: merge.characterId,
      type: "experience",
      content: merge.content,
      importance: merge.importance,
      epistemic: "witnessed",
      aboutProtagonist: merge.aboutProtagonist,
      keywords: merge.keywords,
      turn: delta.turn,
    });
  }
  if (delta.chapterEnd) {
    if (!s.chapters.length) s.chapters.push({ index: 1, title: "", summary: "", status: "active", startedTurn: 1 });
    const ch = s.chapters.at(-1)!;
    Object.assign(ch, { title: delta.chapterEnd.title, summary: delta.chapterEnd.summary, status: "completed" });
    s.chapters.push({ index: ch.index + 1, title: "", summary: "", status: "active", startedTurn: delta.turn + 1 });
    s.memories.push({
      id: ids(),
      characterId: null,
      type: "milestone",
      content: chapterMemory(ch.index, delta.chapterEnd),
      importance: 8,
      epistemic: "witnessed",
      aboutProtagonist: true,
      keywords: keywordsOf(delta.chapterEnd.title),
      turn: delta.turn,
    });
  }
  s.session.lastPlayedAt = now;
  return s;
}

export function endingMemory(end: { title: string; epilogue: string }) {
  return `The story ended: "${end.title}". ${end.epilogue}`.slice(0, 1200);
}

export function chapterMemory(index: number, end: { title: string; summary: string }) {
  return `Chapter ${index}, "${end.title}", ended: ${end.summary}`.slice(0, 1200);
}
