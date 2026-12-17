import { z } from "zod";
import { registerMockResponder } from "@/lib/ai/providers/mock";
import { STAGE_POSITIONS } from "@/lib/visuals/resolve";
import { describeCatalogForPrompt, type VisualCatalog } from "@/lib/visuals/catalog";
import { currentChapter, EPISTEMIC, IMPORTANCE, MEMORY_TYPES, RELATIONSHIP_DIMENSIONS, type StoryMemory, type StoryState } from "./types";

/**
 * narrate_turn: one structured call per turn. The model writes the scene
 * (narration and character lines), picks visuals from the catalog, offers
 * choices, and proposes state changes. Nothing it proposes is trusted: the
 * engine validates and clamps every change before saving (see delta.ts).
 */

const modelVisualSchema = z.object({
  location: z.string().nullable().describe("Location ref (e.g. L1), or null to stay"),
  background: z.string().nullable().describe("Background ref only if the location has none; usually null"),
  characters: z
    .array(
      z.object({
        character: z.string().describe("Character ref, e.g. C1"),
        position: z.enum(STAGE_POSITIONS).nullable(),
        expression: z.string().nullable().describe("One of the character's listed expressions"),
        pose: z.string().nullable(),
        outfit: z.string().nullable(),
      }),
    )
    .describe("Who is visible at the END of this turn, at most 4"),
  illustration: z.string().nullable().describe("Illustration ref, only when its condition has just been met"),
});

export const turnOutputSchema = z.object({
  beats: z
    .array(
      z.object({
        kind: z.enum(["narration", "dialogue", "thought"]),
        speaker: z.string().nullable().describe("Character ref for dialogue/thought; null for narration"),
        text: z.string(),
        expression: z.string().nullable(),
      }),
    )
    .describe("2 to 8 beats, in order"),
  visual: modelVisualSchema,
  choices: z.array(z.object({ text: z.string() })).describe("2 to 4 distinct options for the protagonist"),
  state: z.object({
    relationshipChanges: z.array(
      z.object({
        character: z.string(),
        dimension: z.enum(RELATIONSHIP_DIMENSIONS),
        amount: z.number().int().describe("Usually ±1 to ±8, at most ±15"),
        reason: z.string(),
      }),
    ),
    npcRelationshipChanges: z
      .array(
        z.object({
          from: z.string().describe("Ref of the character whose feelings change"),
          to: z.string().describe("Ref of the other character"),
          dimension: z.enum(RELATIONSHIP_DIMENSIONS),
          amount: z.number().int(),
          reason: z.string(),
        }),
      )
      .describe("Changes in how cast members feel about each other (not the protagonist)"),
    memories: z.array(
      z.object({
        character: z.string().nullable().describe("Ref of who remembers it; null for a story-level milestone"),
        type: z.enum(MEMORY_TYPES),
        content: z.string().describe("Written from that character's perspective"),
        importance: z.number().int().describe("1 (trivial) to 10 (life-changing)"),
        epistemic: z.enum(EPISTEMIC),
        aboutProtagonist: z.boolean(),
        keywords: z.array(z.string()),
      }),
    ),
    event: z
      .object({ title: z.string(), description: z.string(), importance: z.enum(IMPORTANCE), witnesses: z.array(z.string()) })
      .nullable()
      .describe("Only for something that actually happened and matters later"),
    knowledge: z
      .array(
        z.object({
          event: z.string().describe('Event ref (E1…) or "new" for this turn\'s event'),
          character: z.string().describe("Ref of the character who now knows"),
          how: z.enum(["told", "rumor", "deduced"]),
          believedVersion: z.string().nullable().describe("What they believe happened, if it differs from the truth; else null"),
        }),
      )
      .describe("Characters who learn about an event without witnessing it"),
    flags: z.array(z.object({ key: z.string(), value: z.string() })),
    scheduleConsequences: z.array(z.object({ description: z.string(), triggerCondition: z.string(), afterTurns: z.number().int() })),
    firedConsequences: z.array(z.string()).describe("Refs (Q1…) of pending consequences that happened this turn"),
    entering: z
      .array(z.object({ character: z.string(), reason: z.string().describe("Why they come, in a few words, from their own point of view") }))
      .describe("Characters who arrive this turn"),
    leaving: z
      .array(z.object({ character: z.string(), reason: z.string().describe("Why they go, in a few words") }))
      .describe("Characters who leave this turn"),
    agendas: z
      .array(
        z.object({
          character: z.string(),
          goal: z.string().describe("What they want right now, in a short phrase; empty to keep the current one"),
          whereabouts: z.string().describe("If off stage: where they are and what they're doing; else empty"),
        }),
      )
      .describe("Update when a character's goal changes or when they go off stage"),
    moods: z.array(z.object({ character: z.string(), mood: z.string() })),
    summary: z.string().nullable().describe("Updated story-so-far summary when asked, else null"),
    ending: z
      .object({
        title: z.string().describe("Name of this ending"),
        kind: z.enum(["happy", "bittersweet", "tragic", "open"]),
        epilogue: z.string().describe("3 to 6 sentences: how things settle for the protagonist and each character"),
      })
      .nullable()
      .describe("Only when the story genuinely concludes; else null"),
    chapterEnd: z
      .object({ title: z.string().describe("Short evocative chapter title"), summary: z.string().describe("2 to 3 sentences: what happened and what changed") })
      .nullable()
      .describe("Only when this chapter's arc reaches a natural turning point; else null"),
  }),
});
export type TurnOutput = z.infer<typeof turnOutputSchema>;

export const NARRATE_SYSTEM = `You are the storyteller of an anime visual novel. You narrate, direct the scene and voice every character except the protagonist.

Rules:
- The player controls the protagonist. Never write the protagonist's dialogue, thoughts or decisions beyond what the player just did. Address the protagonist as "you".
- Keep every character consistent with their sheet: personality, speech style, goals and secrets. Characters only know what they witnessed, were told or remember. They may lie or hide things, but stay in character.
- Characters' behaviour must follow their relationship with the protagonist and their memories. If they remember a promise, a slight or a kindness, let it show.
- Knowledge is real: a character only knows events listed as known to them, and acts on the version they believe. When someone learns of an event (told, rumour, deduction), record it in state.knowledge, with believedVersion when what they heard is distorted.
- Pending consequences are real. When one's trigger condition is met, make it happen and list its ref in firedConsequences.
- Choices: 2 to 4 short, distinct actions or lines the protagonist could take. Never reveal hidden numbers, flags or outcomes in choice text.
- Characters are people with their own lives. Each has a current goal (AGENDAS) and pursues it: they start conversations, change the subject, interrupt, ask for things, or leave to do something else. Off-stage characters keep doing what AGENDAS says and may arrive on their own when their goal brings them here (state.entering, with their reason). At most one unprompted arrival or departure per turn, and only when it makes sense. Update agendas when a goal is reached, abandoned or changes, and give whereabouts when someone leaves.
- Multi-character scenes: when several characters are present, let them talk to each other as well as to the protagonist, and let their relationships with each other show. Keep at most three characters on stage.
- Characters also have feelings about each other (npcRelationshipChanges): jealousy, rivalry, friendship between cast members should shift when the story gives them reason.
- Relationship changes are small and justified (usually ±1 to ±8). Only change what this turn's events earn. Give a short reason.
- Memories: record what characters would genuinely remember from this turn (promises, revelations, arguments, kindnesses), from their own perspective, with an honest epistemic status. 0 to 4 per turn.
- Visuals: use only refs listed in the visual catalog. Pick expressions each character actually has; if unsure, use neutral. Show an illustration only when its condition has just been met.
- Writing: vivid but concise visual novel prose. Each beat is one narration paragraph or one character line. 2 to 8 beats per turn. Match the scenario's tone and pacing.
- Chapters: when the current chapter's arc reaches a natural turning point (usually after 6 to 15 turns), close it with state.chapterEnd (title and summary). The next turn opens a new chapter; let it feel like one. Otherwise chapterEnd is null.
- Endings: from turn 8 on, the story may end when its central conflict is resolved or the protagonist's choices close it off. Then write the final beats and state.ending (title, kind, epilogue). Different choices must lead to different endings: base the kind on the relationships, decisions and consequences. Never end early just to wrap up.
- Content: keep it suitable for a general audience unless the scenario clearly sets otherwise; no sexual content involving minors under any circumstances.`;

const DIM_WORDS = (v: number) => (v >= 60 ? "very high" : v >= 30 ? "high" : v >= 10 ? "some" : v > -10 ? "neutral" : v > -30 ? "low" : "very low");

/** Builds the per-turn context message. Stable parts come first for caching. */
type TurnContextOpts = {
  state: StoryState;
  catalog: VisualCatalog;
  memories: StoryMemory[];
  action: string;
  wantSummary: boolean;
};

export function buildTurnContext(opts: TurnContextOpts): string {
  const { stable, volatile } = buildTurnContextParts(opts);
  return `${stable}\n${volatile}`;
}

/**
 * The turn's context in two parts, for prompt caching:
 * - stable: the story's world, protagonist, cast and art catalog. It only
 *   changes when the player edits art mid-story, so every turn of the story
 *   re-reads it from the cache.
 * - volatile: this turn's state, memories, dialogue and action.
 */
export function buildTurnContextParts(opts: TurnContextOpts): { stable: string; volatile: string } {
  const { state, catalog, memories } = opts;
  const s = state.snapshot;
  const refOf = new Map(catalog.characters.map((c) => [c.id, c.ref]));
  const ref = (id: string | null) => (id ? (refOf.get(id) ?? "?") : "story");
  const nameOf = new Map(s.cast.map((c) => [c.characterId, c.name]));
  const out: string[] = [];

  out.push(`STORY: ${s.title}`);
  out.push(`Genres: ${s.genres.join(", ") || "—"} · Tone: ${s.tone || "—"} · Pacing: ${s.pacing}`);
  if (s.premise) out.push(`Premise: ${s.premise}`);
  if (s.setting) out.push(`Setting: ${s.setting}`);
  if (s.worldBuilding) out.push(`World: ${s.worldBuilding}`);
  if (s.initialConflict) out.push(`Central conflict: ${s.initialConflict}`);
  if (s.worldFacts.length) out.push("World facts:\n" + s.worldFacts.map((f) => `- [${f.category}] ${f.title}: ${f.content}`).join("\n"));
  const p = s.protagonist;
  out.push(
    `\nPROTAGONIST (played by the user): ${p.name}${p.pronouns ? ` (${p.pronouns})` : ""}${p.age ? `, ${p.age}` : ""}` +
      [p.appearance && `\nAppearance: ${p.appearance}`, p.personality && `\nPersonality: ${p.personality}`, p.backstory && `\nBackstory: ${p.backstory}`]
        .filter(Boolean)
        .join(""),
  );

  out.push("\nCAST:");
  for (const c of s.cast) {
    out.push(`- ${ref(c.characterId)}: ${c.name} [${c.role}] ${c.sheet}`);
    if (c.secrets.length) out.push(`  Secrets (hidden from the protagonist): ${c.secrets.join("; ")}`);
  }
  for (const r of s.npcRelationships) {
    out.push(`- ${nameOf.get(r.fromCharacterId)} → ${nameOf.get(r.toCharacterId)}: ${r.label}${r.description ? ` (${r.description})` : ""}`);
  }

  out.push("\n" + describeCatalogForPrompt(catalog));

  // ---- volatile state below ----
  const stableEnd = out.length;
  out.push(`TURN: ${state.session.turn + 1}`);
  const chapter = currentChapter(state);
  out.push(`CHAPTER: ${chapter.index} (started turn ${chapter.startedTurn}; this is turn ${state.session.turn + 2 - chapter.startedTurn} of the chapter)`);
  const earlier = state.chapters.filter((c) => c.status === "completed");
  if (earlier.length) out.push("EARLIER CHAPTERS:\n" + earlier.map((c) => `- ${c.index}. ${c.title}: ${c.summary}`).join("\n"));
  const loc = s.locations.find((l) => l.id === state.session.locationId);
  const locRef = catalog.locations.find((l) => l.id === state.session.locationId)?.ref;
  out.push(`CURRENT LOCATION: ${loc ? `${locRef} ${loc.name}` : "unspecified"}`);
  const present = state.characters.filter((c) => c.isPresent);
  out.push(`PRESENT: ${present.map((c) => `${ref(c.characterId)} ${nameOf.get(c.characterId)}${c.mood ? ` (${c.mood})` : ""}`).join(", ") || "nobody but the protagonist"}`);
  const away = state.characters.filter((c) => !c.isPresent);
  if (away.length) out.push(`ELSEWHERE: ${away.map((c) => `${ref(c.characterId)} ${nameOf.get(c.characterId)}`).join(", ")}`);
  out.push("\nAGENDAS (hidden from the player; set one for anyone without a goal):");
  for (const c of state.characters) {
    out.push(`- ${ref(c.characterId)} ${nameOf.get(c.characterId)}: wants ${c.goal || "(no goal yet)"}${!c.isPresent ? `; now ${c.whereabouts || "somewhere else"}` : ""}`);
  }

  out.push("\nRELATIONSHIPS TOWARD THE PROTAGONIST (hidden from the player):");
  for (const r of state.relationships) {
    const dims = RELATIONSHIP_DIMENSIONS.filter((d) => r[d] !== 0).map((d) => `${d} ${r[d]} (${DIM_WORDS(r[d])})`);
    out.push(`- ${ref(r.characterId)} ${nameOf.get(r.characterId)}: ${r.label}; ${dims.join(", ") || "no feelings yet"}`);
  }

  const pairs = new Map<string, string>();
  for (const r of s.npcRelationships) pairs.set(`${r.fromCharacterId}>${r.toCharacterId}`, r.label);
  for (const r of state.npcRelationships) if (!pairs.has(`${r.fromId}>${r.toId}`)) pairs.set(`${r.fromId}>${r.toId}`, r.label);
  if (pairs.size) {
    out.push("\nRELATIONSHIPS BETWEEN CHARACTERS (directed, hidden from the player):");
    for (const [k, label] of pairs) {
      const [from, to] = k.split(">");
      const r = state.npcRelationships.find((x) => x.fromId === from && x.toId === to);
      const dims = r ? RELATIONSHIP_DIMENSIONS.filter((d) => r[d] !== 0).map((d) => `${d} ${r[d]}`) : [];
      out.push(`- ${ref(from)} ${nameOf.get(from)} → ${ref(to)} ${nameOf.get(to)}: ${label || "—"}${dims.length ? `; ${dims.join(", ")}` : ""}`);
    }
  }

  if (state.session.runningSummary) out.push(`\nSTORY SO FAR: ${state.session.runningSummary}`);
  if (memories.length) {
    out.push("\nRELEVANT MEMORIES (from the database; characters genuinely remember these):");
    for (const m of memories) {
      out.push(`- ${ref(m.characterId)} [${m.type}, ${m.epistemic}, importance ${m.importance}, turn ${m.turn}]: ${m.content}`);
    }
  }
  const events = state.events.slice(0, 8);
  if (events.length) {
    out.push("\nRECENT EVENTS (ground truth; characters only know what is listed for them):");
    events.forEach((e, i) => {
      const known = (e.knowledge ?? []).map(
        (k) => `${ref(k.characterId)} ${nameOf.get(k.characterId)} (${k.how}${k.believedVersion ? `, believes: "${k.believedVersion}"` : ""})`,
      );
      const unknown = s.cast.filter((c) => !(e.knowledge ?? []).some((k) => k.characterId === c.characterId)).map((c) => `${ref(c.characterId)} ${c.name}`);
      out.push(
        `- E${i + 1} (turn ${e.turn}, ${e.importance}) ${e.title}: ${e.description}` +
          `\n  Known by: ${known.join(", ") || "only the protagonist"}${unknown.length ? `. Not known to: ${unknown.join(", ")}` : ""}`,
      );
    });
  }
  const flags = Object.entries(state.flags);
  if (flags.length) out.push("\nSTORY FLAGS: " + flags.map(([k, v]) => `${k}=${v}`).join(", "));
  const pending = state.consequences.filter((c) => c.status === "pending");
  if (pending.length) {
    out.push("\nPENDING CONSEQUENCES:");
    pending.forEach((c, i) => {
      const due = c.earliestTurn <= state.session.turn + 1;
      out.push(`- Q${i + 1} [${due ? "due" : `from turn ${c.earliestTurn}`}]: ${c.description} (when: ${c.triggerCondition || "any time"})`);
    });
  }

  const recent = state.messages.slice(-24);
  if (recent.length) {
    out.push("\nRECENT DIALOGUE:");
    for (const m of recent) {
      const who = m.kind === "player" ? p.name : m.kind === "narration" ? "Narration" : (m.speakerName ?? "?");
      out.push(`${who}${m.kind === "thought" ? " (thinking)" : ""}: ${m.content}`);
    }
  }

  out.push(`\nPLAYER ACTION: ${opts.action}`);
  if (opts.wantSummary) out.push("Also write an updated STORY SO FAR summary (under 200 words) in state.summary.");
  return { stable: out.slice(0, stableEnd).join("\n"), volatile: out.slice(stableEnd).join("\n") };
}

// ---------------------------------------------------------------------------
// Demo storyteller: deterministic, but it really reads the state it is given,
// so memories, relationships and consequences visibly carry over in demo mode.
// ---------------------------------------------------------------------------
const POSITIVE = /\b(thank|thanks|smile|kind|help|warm|sorry|compliment|friend|together|yes|agree|promise|gift|praise|listen|gentle|support|hug|laugh|greet)/i;
const NEGATIVE = /\b(ignore|insult|refuse|distance|cold|lie|no\b|leave|mock|tease|rude|angry|shout|threat|walk away|dismiss|blame|betray)/i;

registerMockResponder("narrate_turn", (req) => {
  const last = req.messages.at(-1);
  const ctx =
    typeof last?.content === "string"
      ? last.content
      : (last?.content ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n");
  const section = (name: string) => {
    const i = ctx.indexOf(`\n${name}`);
    if (i < 0) return [];
    const rest = ctx.slice(i + 1).split("\n").slice(1);
    const end = rest.findIndex((l) => !l.startsWith("- ") && !l.startsWith("  "));
    return end < 0 ? rest : rest.slice(0, end);
  };
  const turn = Number(/^TURN: (\d+)/m.exec(ctx)?.[1] ?? 1);
  const protagonist = /^PROTAGONIST \(played by the user\): ([^(,\n]+)/m.exec(ctx)?.[1]?.trim() ?? "you";
  const cast = section("CAST:")
    .map((l) => /^- (C\d+): ([^[]+?) \[/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ ref: m[1], name: m[2].trim() }));
  const action = /^PLAYER ACTION: (.*)$/m.exec(ctx)?.[1] ?? "";
  const opening = /^Begin the story/.test(action);
  const said = /"(.*)"/.exec(action)?.[1] ?? action;
  const hereRef = /^CURRENT LOCATION: (L\d+)/m.exec(ctx)?.[1] ?? /^- (L\d+): .*\[default\]/m.exec(ctx)?.[1] ?? null;
  // "go to <place>" moves the scene to a listed location with that name.
  const goto = /\bgo to (?:the )?([^.!?"]+)/i.exec(said)?.[1]?.trim().toLowerCase();
  const movedRef = goto
    ? section("LOCATIONS (set `location` to one ref):")
        .map((l) => /^- (L\d+): ([^[—]+?)(?: \[default\])?(?: — .*)?$/.exec(l))
        .find((m) => m && m[2].trim().toLowerCase() === goto)?.[1]
    : undefined;
  const locRef = movedRef ?? hereRef;
  // Alternate who takes the lead so every cast member builds up memories.
  const lead = cast.length ? cast[(turn - 1) % cast.length] : null;
  const present: string[] = (/^PRESENT: (.*)$/m.exec(ctx)?.[1] ?? "").match(/\bC\d+\b/g) ?? [];
  const memories = section("RELEVANT MEMORIES").filter((l) => lead && l.startsWith(`- ${lead.ref} `));
  const dueConsequence = section("PENDING CONSEQUENCES:").find((l) => l.includes("[due]"));
  const illustrations = section("CINEMATIC ILLUSTRATIONS").map((l) => /^- (I\d+):/.exec(l)?.[1]).filter(Boolean) as string[];
  const tone = POSITIVE.test(said) ? "positive" : NEGATIVE.test(said) ? "negative" : "neutral";
  const exprFor = tone === "positive" ? "happy" : tone === "negative" ? "angry" : "neutral";

  const beats: TurnOutput["beats"] = [];
  const state: TurnOutput["state"] = {
    relationshipChanges: [],
    npcRelationshipChanges: [],
    knowledge: [],
    memories: [],
    event: null,
    flags: [],
    scheduleConsequences: [],
    firedConsequences: [],
    entering: [],
    leaving: [],
    agendas: [],
    moods: [],
    summary: null,
    chapterEnd: null,
    ending: null,
  };

  if (opening) {
    const opening = /Opening situation: (.*)$/m.exec(action)?.[1] ?? "The story begins.";
    beats.push({ kind: "narration", speaker: null, text: `[Demo storyteller] ${opening}`, expression: null });
    if (lead) {
      beats.push({ kind: "dialogue", speaker: lead.ref, text: `So you're ${protagonist}. I've heard about you.`, expression: "neutral" });
      state.flags.push({ key: `met_${lead.name.toLowerCase().split(" ")[0]}`, value: "true" });
      state.agendas.push({ character: lead.ref, goal: `size up ${protagonist}`, whereabouts: "" });
      state.event = { title: `Meeting ${lead.name}`, description: `${protagonist} met ${lead.name} for the first time.`, importance: "moderate", witnesses: [lead.ref] };
      state.memories.push({
        character: lead.ref,
        type: "experience",
        content: `I met ${protagonist} today.`,
        importance: 4,
        epistemic: "witnessed",
        aboutProtagonist: true,
        keywords: ["met", "first"],
      });
    }
  } else {
    beats.push({ kind: "narration", speaker: null, text: `[Demo storyteller] You ${action.startsWith("chose") ? "decide" : "say"}: "${said}"`, expression: null });
    if (dueConsequence) {
      const q = /^- (Q\d+) \[due\]: (.*?) \(when:/.exec(dueConsequence);
      if (q) {
        beats.push({ kind: "narration", speaker: null, text: `Something from earlier catches up with you: ${q[2]}`, expression: null });
        state.firedConsequences.push(q[1]);
        // The story spreads: someone else hears a slanted version of the latest event.
        const listener = cast.find((c) => lead && c.ref !== lead.ref);
        if (listener && /^- E1 /m.test(ctx)) {
          state.knowledge.push({ event: "E1", character: listener.ref, how: "rumor", believedVersion: `${protagonist} was cruel for no reason.` });
        }
      }
    }
    if (lead) {
      if (memories.length) {
        const recalled = /\]: (.*)$/.exec(memories[0])?.[1] ?? "";
        beats.push({ kind: "dialogue", speaker: lead.ref, text: `I haven't forgotten, you know. ${recalled}`, expression: exprFor === "angry" ? "angry" : "neutral" });
      }
      const reply =
        tone === "positive"
          ? `That's… actually kind of you. Thank you.`
          : tone === "negative"
            ? `Fine. I'll remember that.`
            : `Hm. Go on, then.`;
      beats.push({ kind: "dialogue", speaker: lead.ref, text: reply, expression: exprFor });
      const deltas: [TurnOutput["state"]["relationshipChanges"][number]["dimension"], number][] =
        tone === "positive" ? [["affection", 6], ["trust", 4]] : tone === "negative" ? [["trust", -6], ["friendship", -4]] : [["friendship", 2]];
      for (const [dimension, amount] of deltas) {
        state.relationshipChanges.push({ character: lead.ref, dimension, amount, reason: `Reacted to: "${said.slice(0, 60)}"` });
      }
      state.memories.push({
        character: lead.ref,
        type: tone === "negative" ? "argument" : "conversation",
        content: `${protagonist} said "${said.slice(0, 120)}" to me.`,
        importance: tone === "neutral" ? 3 : 6,
        epistemic: "witnessed",
        aboutProtagonist: true,
        keywords: said.toLowerCase().match(/[a-z]{4,}/g)?.slice(0, 5) ?? [],
      });
      state.moods.push({ character: lead.ref, mood: tone === "positive" ? "warm" : tone === "negative" ? "hurt" : "curious" });
      // Characters act on their own account: someone off stage comes looking, and goals follow the mood.
      if (!present.includes(lead.ref)) state.entering.push({ character: lead.ref, reason: `came looking for ${protagonist}` });
      state.agendas.push({
        character: lead.ref,
        goal: tone === "positive" ? `get closer to ${protagonist}` : tone === "negative" ? `keep ${protagonist} at arm's length` : `work out what ${protagonist} is after`,
        whereabouts: "",
      });
      if (tone === "negative") {
        state.scheduleConsequences.push({
          description: `${lead.name} tells others how ${protagonist} treated them.`,
          triggerCondition: "the next time other people are around",
          afterTurns: 2,
        });
      }
      state.flags.push({ key: "last_tone", value: tone });
      // Someone else present reacts to how the lead was treated.
      const other = cast.find((c) => c.ref !== lead.ref && present.includes(c.ref));
      if (other && tone === "negative") {
        state.leaving.push({ character: other.ref, reason: "doesn't want to be part of this" });
        state.agendas.push({ character: other.ref, goal: `check on ${lead.name} later`, whereabouts: "waiting outside" });
      }
      if (other && tone !== "neutral") {
        state.npcRelationshipChanges.push(
          tone === "positive"
            ? { from: other.ref, to: lead.ref, dimension: "jealousy", amount: 4, reason: `Saw how warmly ${protagonist} treated ${lead.name}` }
            : { from: other.ref, to: lead.ref, dimension: "friendship", amount: 3, reason: `Felt for ${lead.name} after ${protagonist}'s coldness` },
        );
      }
    }
  }
  const chapterTurn = Number(/^CHAPTER: \d+ \(started turn \d+; this is turn (\d+) of the chapter\)/m.exec(ctx)?.[1] ?? 1);
  const chapterNo = Number(/^CHAPTER: (\d+)/m.exec(ctx)?.[1] ?? 1);
  if (!opening && chapterTurn >= 5) {
    state.chapterEnd = {
      title: lead ? `${lead.name}'s first impressions` : "First steps",
      summary: `[Demo] Chapter ${chapterNo} closes after ${chapterTurn} turns${lead ? `; ${protagonist} and ${lead.name} know where they stand` : ""}.`,
    };
    beats.push({ kind: "narration", speaker: null, text: "The day draws to a close. Whatever comes next, today has changed something.", expression: null });
  }
  if (!opening && turn >= 8 && /\b(goodbye|farewell|the end)\b/i.test(said)) {
    const kind = tone === "positive" ? "happy" : tone === "negative" ? "tragic" : "open";
    state.ending = {
      title: lead ? `${lead.name}: ${kind === "happy" ? "Together" : kind === "tragic" ? "Apart" : "Unwritten"}` : "The end",
      kind,
      epilogue: `[Demo] ${protagonist} says goodbye after ${turn} turns.${lead ? ` ${lead.name} remembers it ${kind === "happy" ? "fondly" : kind === "tragic" ? "with regret" : "and wonders what comes next"}.` : ""}`,
    };
    state.chapterEnd = null;
    beats.push({ kind: "narration", speaker: null, text: "And so, this story comes to its end.", expression: null });
  }
  const illustration = !opening && turn >= 4 && illustrations.length && !ctx.includes("illustration_shown") ? illustrations[0] : null;
  if (illustration) state.flags.push({ key: "illustration_shown", value: "true" });

  return {
    beats,
    visual: {
      location: locRef,
      background: null,
      // The lead plus up to two others who are present.
      characters: lead
        ? [
            { character: lead.ref, position: null, expression: beats.at(-1)?.expression ?? "neutral", pose: null, outfit: null },
            ...present
              .filter((r) => r !== lead.ref && !state.leaving.some((x) => x.character === r))
              .slice(0, 2)
              .map((r) => ({ character: r, position: null, expression: "neutral", pose: null, outfit: null })),
          ]
        : [],
      illustration,
    },
    choices: lead
      ? [
          { text: `Smile and thank ${lead.name}` },
          { text: `Ask ${lead.name} what they're hiding` },
          { text: `Ignore ${lead.name} and walk away` },
        ]
      : [{ text: "Look around" }, { text: "Wait and see what happens" }],
    state: { ...state, summary: /Also write an updated STORY SO FAR/.test(ctx) ? `[Demo] ${protagonist} has spent ${turn} turns at ${locRef ?? "the scene"}.` : null },
  };
});
