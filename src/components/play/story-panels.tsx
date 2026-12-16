"use client";

import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { RELATIONSHIP_DIMENSIONS, UNSIGNED_DIMENSIONS } from "@/lib/story/types";
import { buildRecap, feeling } from "@/lib/story/recap";
import type { PlayView } from "@/lib/story/view";
import { cn } from "@/lib/utils/cn";

/**
 * Everything said so far (the most recent lines the server sent), grouped by
 * turn. Each earlier turn can be branched from: "what if I'd chosen
 * differently after this?"
 */
export function BacklogModal({
  open,
  onClose,
  view,
  onBranch,
  branching,
}: {
  open: boolean;
  onClose: () => void;
  view: PlayView;
  onBranch?: (turn: number) => void;
  branching?: boolean;
}) {
  const lastOfTurn = new Map<number, number>();
  for (const m of view.messages) lastOfTurn.set(m.turn, m.seq);
  return (
    <Modal open={open} onClose={onClose} title="Backlog">
      <p className="px-5 pt-4 text-xs text-ink-faint">Want to try another path? Branch from the end of an earlier turn: the original story stays as it is.</p>
      <ol className="grid gap-3 p-5" data-testid="backlog">
        {view.messages.map((m) => (
          <li key={m.seq} className={cn("text-sm", m.kind === "player" && "rounded-lg bg-accent-soft px-3 py-2")}>
            {m.kind === "narration" ? (
              <p className="italic text-ink-muted">{m.content}</p>
            ) : m.kind === "system" ? (
              <p className="text-xs uppercase tracking-widest text-ink-faint" data-testid="movement">
                {m.content}
              </p>
            ) : (
              <p>
                <span className="font-semibold text-ink">{m.kind === "player" ? view.protagonistName : m.speakerName}</span>
                <span className="text-ink-muted">{m.kind === "thought" ? " (thinking): " : ": "}</span>
                <span className="text-ink">{m.content}</span>
              </p>
            )}
            {onBranch && lastOfTurn.get(m.turn) === m.seq && m.turn >= 1 && m.turn < view.session.turn && (
              <div className="mt-2 flex items-center gap-2 border-b border-dashed border-line pb-2 text-xs text-ink-faint">
                <span>End of turn {m.turn}</span>
                <button
                  type="button"
                  disabled={branching}
                  onClick={() => onBranch(m.turn)}
                  className="rounded-full border border-line px-2.5 py-0.5 text-ink-muted hover:border-accent hover:text-ink disabled:opacity-50"
                  aria-label={`Branch from turn ${m.turn}`}
                >
                  Branch from here
                </button>
              </div>
            )}
          </li>
        ))}
        {!view.messages.length && <li className="text-sm text-ink-muted">Nothing has happened yet.</li>}
      </ol>
    </Modal>
  );
}

const KNOW_LABEL = { witnessed: "saw it", told: "was told", rumor: "heard a rumour", deduced: "worked it out" } as const;

/** A qualitative read of a relationship, for players who hide the numbers. */

/**
 * The story's saved state: relationships, what each character remembers,
 * flags and key events. It's read straight from the database, so it's the
 * proof that choices stick.
 */
export function StoryNotesModal({
  open,
  onClose,
  view,
  usedMemoryIds,
  showValues,
  onRecap,
}: {
  open: boolean;
  onClose: () => void;
  view: PlayView;
  usedMemoryIds: string[];
  showValues: boolean;
  onRecap?: () => void;
}) {
  const used = new Set(usedMemoryIds);
  const nameOf = new Map(view.cast.map((c) => [c.characterId, c.name]));
  const memories = [...view.memories].sort((a, b) => b.turn - a.turn || b.importance - a.importance);
  const flags = Object.entries(view.flags);

  return (
    <Modal open={open} onClose={onClose} title="Story notes">
      <div className="grid gap-6 p-5" data-testid="story-notes">
        {onRecap && view.session.turn >= 2 && (
          <button type="button" onClick={onRecap} className="justify-self-start rounded-full border border-line px-3 py-1 text-xs text-ink-muted hover:border-accent hover:text-ink">
            Read the recap (Previously…)
          </button>
        )}
        <section>
          <h3 className="mb-2 font-display text-base font-semibold">Relationships</h3>
          <ul className="grid gap-3 sm:grid-cols-2">
            {view.relationships.map((r) => {
              const mood = view.characters.find((c) => c.characterId === r.characterId)?.mood;
              return (
                <li key={r.characterId} className="rounded-xl border border-line p-3" data-testid="relationship">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{nameOf.get(r.characterId) ?? "Someone"}</span>
                    <Badge tone="accent">{feeling(r)}</Badge>
                  </div>
                  <p className="text-xs text-ink-faint">
                    {r.label}
                    {mood && ` · feeling ${mood}`}
                  </p>
                  {showValues && (
                    <dl className="mt-2 grid gap-1">
                      {RELATIONSHIP_DIMENSIONS.filter((d) => r[d] !== 0).map((d) => (
                        <div key={d} className="flex items-center gap-2 text-xs">
                          <dt className="w-20 capitalize text-ink-muted">{d}</dt>
                          <dd className="flex flex-1 items-center gap-2">
                            <Bar value={r[d]} unsigned={UNSIGNED_DIMENSIONS.has(d)} />
                            <span className="w-8 text-right tabular-nums text-ink" data-testid={`rel-${d}`}>
                              {r[d]}
                            </span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              );
            })}
          </ul>
          {view.npcRelationships.length > 0 && (
            <>
              <h4 className="mb-2 mt-4 text-sm font-semibold text-ink">Between characters</h4>
              <ul className="grid gap-2 sm:grid-cols-2" data-testid="npc-relationships">
                {view.npcRelationships.map((r) => (
                  <li key={`${r.fromId}>${r.toId}`} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-ink">
                      {nameOf.get(r.fromId) ?? "Someone"} → {nameOf.get(r.toId) ?? "someone"}
                      {r.label && <span className="text-ink-faint"> · {r.label}</span>}
                    </span>
                    {showValues ? (
                      <span className="shrink-0 text-xs tabular-nums text-ink-muted">
                        {RELATIONSHIP_DIMENSIONS.filter((d) => r[d] !== 0)
                          .map((d) => `${d} ${r[d]}`)
                          .join(", ")}
                      </span>
                    ) : (
                      <Badge>{feeling(r)}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!showValues && <p className="mt-2 text-xs text-ink-faint">Exact values are hidden. Turn on &ldquo;Show relationship overview&rdquo; in Settings to see them.</p>}
        </section>

        <section>
          <h3 className="mb-2 font-display text-base font-semibold">Memories</h3>
          {usedMemoryIds.length > 0 && <p className="mb-2 text-xs text-ink-faint">Highlighted memories were recalled for the last turn.</p>}
          <ul className="grid gap-2">
            {memories.map((m) => (
              <li
                key={m.id}
                className={cn("rounded-lg border px-3 py-2 text-sm", used.has(m.id) ? "border-accent bg-accent-soft" : "border-line")}
                data-testid="memory"
                data-used={used.has(m.id) || undefined}
              >
                <p className="text-ink">{m.content}</p>
                <p className="mt-0.5 text-[11px] text-ink-faint">
                  {m.characterId ? `${nameOf.get(m.characterId) ?? "Someone"} remembers` : "Story"} · {m.type.replace("_", " ")} · importance {m.importance} · turn {m.turn}
                </p>
              </li>
            ))}
            {!memories.length && <li className="text-sm text-ink-muted">No memories yet.</li>}
          </ul>
        </section>

        <section className="grid gap-6 sm:grid-cols-2">
          <div>
            <h3 className="mb-2 font-display text-base font-semibold">Key events</h3>
            <ul className="grid gap-2 text-sm">
              {view.events.map((e) => (
                <li key={e.id}>
                  <span className="font-semibold text-ink">{e.title}</span>
                  <span className="text-ink-faint"> · turn {e.turn}</span>
                  {e.description && <p className="text-ink-muted">{e.description}</p>}
                  {e.knowledge?.length > 0 && (
                    <p className="text-xs text-ink-faint" data-testid="event-knowledge">
                      Known by:{" "}
                      {e.knowledge
                        .map((k) => `${nameOf.get(k.characterId) ?? "someone"} (${KNOW_LABEL[k.how]}${k.believedVersion ? ", believes another version" : ""})`)
                        .join(", ")}
                    </p>
                  )}
                </li>
              ))}
              {!view.events.length && <li className="text-ink-muted">Nothing major yet.</li>}
            </ul>
          </div>
          <div>
            <h3 className="mb-2 font-display text-base font-semibold">Story flags</h3>
            <ul className="flex flex-wrap gap-1.5" data-testid="flags">
              {flags.map(([k, v]) => (
                <li key={k}>
                  <Badge>
                    {k.replaceAll("_", " ")}
                    {v !== "true" && `: ${v}`}
                  </Badge>
                </li>
              ))}
              {!flags.length && <li className="text-sm text-ink-muted">None yet.</li>}
            </ul>
            {view.pendingThreads > 0 && (
              <p className="mt-3 text-xs text-ink-faint" data-testid="pending-threads">
                {view.pendingThreads === 1 ? "One thing you did hasn't caught up with you yet." : `${view.pendingThreads} things you did haven't caught up with you yet.`}
              </p>
            )}
          </div>
        </section>

        {view.chapters.some((c) => c.status === "completed") && (
          <section>
            <h3 className="mb-2 font-display text-base font-semibold">Chapters</h3>
            <ol className="grid gap-2 text-sm" data-testid="chapters">
              {view.chapters
                .filter((c) => c.status === "completed")
                .map((c) => (
                  <li key={c.index}>
                    <span className="font-semibold text-ink">
                      {c.index}. {c.title}
                    </span>
                    {c.summary && <p className="text-ink-muted">{c.summary}</p>}
                  </li>
                ))}
            </ol>
          </section>
        )}

        {view.session.runningSummary && (
          <section>
            <h3 className="mb-2 font-display text-base font-semibold">Story so far</h3>
            <p className="text-sm text-ink-muted">{view.session.runningSummary}</p>
          </section>
        )}
      </div>
    </Modal>
  );
}

function Bar({ value, unsigned }: { value: number; unsigned: boolean }) {
  const pct = unsigned ? value : (value + 100) / 2;
  return (
    <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-line">
      <span className={cn("absolute inset-y-0 left-0 rounded-full", value < 0 ? "bg-danger" : "bg-accent")} style={{ width: `${Math.max(2, pct)}%` }} />
    </span>
  );
}

/**
 * "Previously…": a recap of the story so far, built from saved state (no AI
 * call). Shown when you come back to a story, and from Story notes.
 */
export function RecapModal({ open, onClose, view }: { open: boolean; onClose: () => void; view: PlayView }) {
  const recap = buildRecap(view);
  if (!recap) return null;
  return (
    <Modal open={open} onClose={onClose} title="Previously…" className="w-[min(96vw,640px)]">
      <div className="grid gap-5 p-6" data-testid="recap">
        <header>
          <p className="text-xs uppercase tracking-[0.3em] text-accent">Previously</p>
          <h2 className="font-display text-2xl font-semibold text-ink">{view.session.title}</h2>
        </header>
        {recap.chapters.length > 0 && (
          <ol className="grid gap-2 text-sm" data-testid="recap-chapters">
            {recap.chapters.map((c) => (
              <li key={c.index}>
                <span className="font-semibold text-ink">
                  Chapter {c.index}: {c.title}.
                </span>{" "}
                <span className="text-ink-muted">{c.summary}</span>
              </li>
            ))}
          </ol>
        )}
        {recap.summary && <p className="whitespace-pre-line text-sm leading-relaxed text-ink-muted" data-testid="recap-summary">{recap.summary}</p>}
        {recap.keyEvents.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs uppercase tracking-widest text-ink-faint">What happened</h3>
            <ul className="grid gap-1 text-sm" data-testid="recap-events">
              {recap.keyEvents.map((e, i) => (
                <li key={i}>
                  <span className="text-ink">{e.title}</span>
                  {e.description && <span className="text-ink-muted">: {e.description}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {recap.bonds.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs uppercase tracking-widest text-ink-faint">Where you stand</h3>
            <ul className="flex flex-wrap gap-2 text-sm" data-testid="recap-bonds">
              {recap.bonds.map((b) => (
                <li key={b.name} className="rounded-full border border-line px-3 py-1">
                  {b.name} <Badge tone="accent">{b.feeling}</Badge>
                </li>
              ))}
            </ul>
          </section>
        )}
        {(recap.lastAction || recap.lastLine) && (
          <section className="rounded-xl border border-line p-4 text-sm">
            <h3 className="mb-1 text-xs uppercase tracking-widest text-ink-faint">
              Last time{recap.location && ` · ${recap.location}`}
            </h3>
            {recap.lastAction && (
              <p className="text-ink-muted">
                You: <span className="text-ink">{recap.lastAction}</span>
              </p>
            )}
            {recap.lastLine && (
              <p className="mt-1 text-ink-muted" data-testid="recap-last-line">
                {recap.lastLine.speaker ? `${recap.lastLine.speaker}: ` : ""}
                <span className="text-ink">{recap.lastLine.text}</span>
              </p>
            )}
          </section>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-white hover:opacity-90" autoFocus>
            Continue the story
          </button>
        </div>
      </div>
    </Modal>
  );
}
