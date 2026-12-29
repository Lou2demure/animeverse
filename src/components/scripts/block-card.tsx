"use client";

import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertTriangle, ArrowDown, ArrowUp, Copy, Eye, GripVertical, ImageIcon, MessageCircle, Mic, Play, ScrollText, Sparkles, Trash2, UserRound, Users, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { withOnScreen } from "@/lib/scripts/arrange";
import { defaultImage, type CompiledBlock } from "@/lib/scripts/compile";
import { BLOCK_TYPES, blockTypeInfo, MAX_BLOCK_TEXT, MAX_PICTURES, newPicture, withSpeaker, withType, type BlockType, type ScriptBlock } from "@/lib/scripts/format";
import type { VisualCatalog } from "@/lib/visuals/catalog";
import type { DialogueAudio } from "@/lib/audio/schemas";
import { BlockAudioEditor } from "./block-audio-editor";
import { BackgroundPicker, IllustrationPicker, imageLabel, ImageStrip, OnScreenPicker, Portrait } from "./pickers";

export const BLOCK_ICON: Record<BlockType, typeof MessageCircle> = { dialogue: MessageCircle, narration: ScrollText, player: UserRound };

/** Everything a card can ask the editor to do. Stable, so cards only re-render when their own block changes. */
export type BlockActions = {
  select: (blockId: string) => void;
  update: (blockId: string, change: (b: ScriptBlock) => ScriptBlock) => void;
  duplicate: (blockId: string) => void;
  remove: (blockId: string) => void;
  move: (blockId: string, by: -1 | 1) => void;
  moveToScene: (blockId: string, sceneId: string) => void;
  previewFrom: (blockId: string) => void;
  addAfter: (blockId: string, type: BlockType) => void;
  defaultSpeaker: (blockId: string) => string | undefined;
};

type Props = {
  block: ScriptBlock;
  index: number;
  total: number;
  selected: boolean;
  catalog: VisualCatalog;
  /** Characters offered as speakers. */
  castIds: string[];
  names: Record<string, string>;
  playerName: string;
  compiled: CompiledBlock | undefined;
  problems: string[];
  otherScenes: { id: string; name: string }[];
  /** Uploaded dialogue audio by id (what blocks' own audio points at). */
  dialogueAudio: Record<string, DialogueAudio>;
  onAudioUploaded: (a: DialogueAudio) => void;
  actions: BlockActions;
  /** The scene at this block, ready to arrange, shown inside the card on small screens. */
  still: React.ReactNode;
};

/** Compares by content where the editor rebuilds arrays on every change. */
function same(a: Props, b: Props) {
  return (
    a.block === b.block &&
    a.index === b.index &&
    a.total === b.total &&
    a.selected === b.selected &&
    a.catalog === b.catalog &&
    a.castIds === b.castIds &&
    a.playerName === b.playerName &&
    (!a.block.audio || a.dialogueAudio[a.block.audio.assetId] === b.dialogueAudio[a.block.audio.assetId]) &&
    a.onAudioUploaded === b.onAudioUploaded &&
    a.actions === b.actions &&
    a.problems.join() === b.problems.join() &&
    a.otherScenes === b.otherScenes &&
    // Only the open card shows the stage, so only it follows changes made in other blocks.
    (!a.selected || (a.compiled === b.compiled && a.still === b.still))
  );
}

/** Scenes with more blocks than this only draw the ones near the screen in full. */
const DRAW_ALL_UP_TO = 40;
const NEAR = "1200px 0px";
const watching = new WeakMap<Element, (near: boolean, height: number) => void>();
let observer: IntersectionObserver | null = null;
function watch(el: Element, onChange: (near: boolean, height: number) => void) {
  observer ??= new IntersectionObserver((entries) => entries.forEach((e) => watching.get(e.target)?.(e.isIntersecting, e.boundingClientRect.height)), { rootMargin: NEAR });
  watching.set(el, onChange);
  observer.observe(el);
  return () => {
    watching.delete(el);
    observer?.unobserve(el);
  };
}

/** A block of the script. In long scenes, blocks far from the screen are only their text, so that writing stays quick. */
export const BlockCard = memo(function BlockCard(props: Props) {
  const { block, index, total, selected } = props;
  const [near, setNear] = useState(false);
  const [height, setHeight] = useState(block.type === "dialogue" ? 210 : 140);
  const watched = useCallback(
    (el: HTMLLIElement) =>
      watch(el, (isNear, h) => {
        setNear(isNear);
        if (!isNear && h) setHeight(h);
      }),
    [],
  );
  if (selected || near || total <= DRAW_ALL_UP_TO) return <FullCard {...props} watched={watched} />;
  return (
    <li ref={watched} style={{ height }} className="vn-panel flex gap-4 overflow-hidden rounded-2xl p-4 text-sm text-ink-muted" data-testid="block" data-type={block.type} data-block={block.id}>
      <span className="text-[10px] tabular-nums text-ink-faint">{index + 1}</span>
      <p className="min-w-0 whitespace-pre-wrap">{block.text}</p>
    </li>
  );
}, same);

function FullCard({ watched, block, index, total, selected, catalog, castIds, names, playerName, compiled, problems, otherScenes, dialogueAudio, onAudioUploaded, actions, still }: Props & { watched: (el: HTMLLIElement) => () => void }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: block.id });
  const row = useCallback(
    (el: HTMLLIElement | null) => {
      setNodeRef(el);
      if (!el) return;
      const stop = watched(el);
      return () => {
        stop();
        setNodeRef(null);
      };
    },
    [setNodeRef, watched],
  );
  const [picker, setPicker] = useState<"background" | "stage" | "illustration" | null>(null);
  const [showStill, setShowStill] = useState(false);
  const Icon = BLOCK_ICON[block.type];
  const speaker = block.characterId ? catalog.characters.find((c) => c.id === block.characterId) : undefined;
  const image = speaker ? (speaker.images.find((i) => i.id === block.imageId) ?? defaultImage(speaker.images)) : null;
  const update = (change: (b: ScriptBlock) => ScriptBlock) => actions.update(block.id, change);
  const set = (patch: Partial<ScriptBlock>) => update((b) => clean({ ...b, ...patch }));
  const n = index + 1;

  const cast = catalog.characters.filter((c) => castIds.includes(c.id) || c.id === block.characterId);
  const background = block.background && nameOfBackground(block, catalog);
  const illustration = block.illustrationId ? (catalog.illustrations.find((i) => i.id === block.illustrationId)?.name ?? "Deleted illustration") : null;
  const pictures = block.pictures ?? [];

  return (
    <li
      ref={row}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("scroll-mb-40 scroll-mt-32", isDragging && "relative z-20 opacity-80")}
      data-testid="block"
      data-type={block.type}
      data-block={block.id}
      // Only writing opens a card on focus. A button must not: focus comes with the press, the cards
      // would change size under the pointer, and the click would miss.
      onFocusCapture={(e) => !selected && e.target instanceof HTMLTextAreaElement && actions.select(block.id)}
      onClick={() => !selected && actions.select(block.id)}
    >
      <div
        className={cn(
          "vn-panel grid grid-cols-[auto_1fr] gap-x-2 rounded-2xl p-3 transition sm:gap-x-3 sm:p-4",
          selected ? "border-accent/60 shadow-glow" : "hover:border-line-strong",
          isDragging && "shadow-panel",
        )}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Drag block ${n} to reorder`}
          className="-ml-1 flex w-7 cursor-grab touch-none flex-col items-center gap-1 rounded-lg py-1 text-ink-faint hover:bg-line hover:text-ink active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
          <span className="text-[10px] tabular-nums">{n}</span>
        </button>

        <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft py-1 pl-2.5 pr-1 text-xs font-medium text-accent">
              <Icon className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">Block type</span>
              <select
                value={block.type}
                onChange={(e) => {
                  const type = e.target.value as BlockType;
                  const who = type === "dialogue" ? actions.defaultSpeaker(block.id) : undefined;
                  update((b) => withType(b, type, who));
                }}
                className="cursor-pointer rounded-full bg-transparent py-0.5 pr-1 focus:outline-none"
                aria-label={`Type of block ${n}`}
              >
                {BLOCK_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="ml-auto flex items-center">
              <IconButton label={`Preview from block ${n}`} onClick={() => actions.previewFrom(block.id)}>
                <Play className="h-4 w-4" />
              </IconButton>
              <IconButton label={`Move block ${n} up`} onClick={() => actions.move(block.id, -1)} disabled={index === 0}>
                <ArrowUp className="h-4 w-4" />
              </IconButton>
              <IconButton label={`Move block ${n} down`} onClick={() => actions.move(block.id, 1)} disabled={index === total - 1}>
                <ArrowDown className="h-4 w-4" />
              </IconButton>
              <IconButton label={`Duplicate block ${n}`} onClick={() => actions.duplicate(block.id)}>
                <Copy className="h-4 w-4" />
              </IconButton>
              <IconButton label={`Delete block ${n}`} onClick={() => actions.remove(block.id)} danger>
                <Trash2 className="h-4 w-4" />
              </IconButton>
            </div>
          </div>

          {block.type === "dialogue" && (
            <div className="flex min-w-0 items-center gap-3">
              <Portrait src={image?.thumb} name={speaker?.name ?? "?"} className="h-12 w-12 rounded-xl border border-line" />
              <div className="min-w-0 flex-1">
                <select
                  value={block.characterId ?? ""}
                  onChange={(e) => e.target.value && update((b) => withSpeaker(b, e.target.value))}
                  aria-label={`Who speaks in block ${n}`}
                  className={cn(
                    "w-full max-w-xs cursor-pointer rounded-lg border bg-bg-elevated/70 px-3 py-1.5 text-sm font-medium focus:border-accent focus:outline-none",
                    block.characterId ? "border-line text-ink" : "border-gold/60 text-ink-muted",
                  )}
                >
                  {!block.characterId && <option value="">Choose a character…</option>}
                  {block.characterId && !speaker && <option value={block.characterId}>{names[block.characterId] ?? "Deleted character"} (deleted)</option>}
                  {cast.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {speaker && !selected && (
                  <p className="mt-0.5 truncate text-xs text-ink-faint">{block.imageId && image ? imageLabel(image) : "Default image"}</p>
                )}
              </div>
            </div>
          )}
          {block.type === "player" && <p className="text-sm font-medium text-ink">{playerName}</p>}

          {selected && speaker && <ImageStrip character={speaker} value={block.imageId} onChange={(imageId) => set({ imageId })} />}

          <BlockText
            value={block.text}
            label={`${blockTypeInfo(block.type).short} text of block ${n}`}
            placeholder={block.type === "dialogue" ? `What does ${speaker?.name ?? "the character"} say?` : block.type === "player" ? `What does ${playerName} say?` : "What happens in the scene?"}
            italic={block.type === "narration"}
            onChange={(text) => update((b) => ({ ...b, text }))}
            onNext={() => actions.addAfter(block.id, block.type)}
          />

          {problems.map((p) => (
            <p key={p} className="flex items-start gap-1.5 text-xs text-gold" role="note" data-testid="block-problem">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {p}
            </p>
          ))}

          {(selected || background || block.onScreen || illustration || pictures.length > 0 || !!block.leaves) && (
            <div className="flex flex-wrap items-center gap-2">
              {(selected || background) && (
                <Extra icon={<ImageIcon className="h-3.5 w-3.5" />} active={!!background} onClick={() => setPicker("background")} onClear={background ? () => set({ background: undefined }) : undefined} clearLabel="Remove the background change">
                  {background ? `Background: ${background}` : "Change background"}
                </Extra>
              )}
              {(selected || block.onScreen) && (
                <Extra icon={<Users className="h-3.5 w-3.5" />} active={!!block.onScreen} onClick={() => setPicker("stage")} onClear={block.onScreen ? () => set({ onScreen: undefined }) : undefined} clearLabel="Go back to automatic">
                  {block.onScreen
                    ? `On screen: ${block.onScreen.length ? block.onScreen.map((c) => catalog.characters.find((x) => x.id === c.characterId)?.name ?? names[c.characterId] ?? "?").join(", ") : "nobody"}`
                    : "Who is on screen"}
                </Extra>
              )}
              {(illustration || (selected && catalog.illustrations.length > 0)) && (
                <Extra icon={<Sparkles className="h-3.5 w-3.5" />} active={!!illustration} onClick={() => setPicker("illustration")} onClear={illustration ? () => set({ illustrationId: undefined }) : undefined} clearLabel="Remove the full-screen illustration">
                  {illustration ? `Full screen: ${illustration}` : "Show illustration"}
                </Extra>
              )}
              {(block.leaves ?? []).map((id) => {
                const name = catalog.characters.find((c) => c.id === id)?.name ?? names[id] ?? "Deleted character";
                return (
                  <Extra key={id} icon={<UserRound className="h-3.5 w-3.5" />} active onClick={() => actions.select(block.id)} onClear={() => set({ leaves: block.leaves!.length > 1 ? block.leaves!.filter((x) => x !== id) : undefined })} clearLabel={`Bring back ${name}`}>
                    Leaves: {name}
                  </Extra>
                );
              })}
              {pictures.map((p) => {
                const copied = p.characterId ? catalog.characters.find((c) => c.id === p.characterId)?.name : undefined;
                const name = copied ? `${copied} (copy)` : (catalog.illustrations.find((i) => i.id === p.illustrationId)?.name ?? "Deleted illustration");
                return (
                  <Extra key={p.id} icon={<Sparkles className="h-3.5 w-3.5" />} active onClick={() => actions.select(block.id)} onClear={() => set({ pictures: pictures.length > 1 ? pictures.filter((x) => x.id !== p.id) : undefined })} clearLabel={`Remove ${name}`}>
                    On the scene: {name}
                  </Extra>
                );
              })}
              {selected && otherScenes.length > 0 && (
                <select
                  value=""
                  onChange={(e) => e.target.value && actions.moveToScene(block.id, e.target.value)}
                  aria-label={`Move block ${n} to another scene`}
                  className="max-w-[12rem] cursor-pointer rounded-full border border-line bg-transparent px-3 py-1.5 text-xs text-ink-muted hover:border-line-strong focus:border-accent focus:outline-none"
                >
                  <option value="">Move to scene…</option>
                  {otherScenes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
              {selected && (
                <button
                  type="button"
                  onClick={() => setShowStill((v) => !v)}
                  aria-expanded={showStill}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-ink-muted hover:border-line-strong hover:text-ink xl:hidden"
                >
                  <Eye className="h-3.5 w-3.5" /> {showStill ? "Hide the scene" : "Arrange the scene"}
                </button>
              )}
            </div>
          )}

          {selected && (
            <BlockAudioEditor
              value={block.audio}
              file={block.audio ? dialogueAudio[block.audio.assetId] : undefined}
              blockLabel={`block ${n}`}
              onChange={(audio) => set({ audio })}
              onUploaded={onAudioUploaded}
            />
          )}
          {!selected && block.audio && (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint" data-testid="block-audio-chip">
              <Mic className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
              <span className="truncate">
                {block.audio.kind === "recording" ? "Recording" : "Voice clip"}: {dialogueAudio[block.audio.assetId]?.name ?? "file no longer available"}
              </span>
            </p>
          )}

          {selected && showStill && <div className="xl:hidden">{still}</div>}
        </div>
      </div>

      <BackgroundPicker
        open={picker === "background"}
        onClose={() => setPicker(null)}
        catalog={catalog}
        value={block.background}
        clearLabel="Keep the current background"
        onPick={(b) => set({ background: b })}
      />
      <OnScreenPicker
        open={picker === "stage"}
        onClose={() => setPicker(null)}
        characters={catalog.characters}
        current={compiled}
        value={block.onScreen}
        onPick={(onScreen) => update((b) => withOnScreen(b, onScreen))}
      />
      <IllustrationPicker
        open={picker === "illustration"}
        onClose={() => setPicker(null)}
        catalog={catalog}
        fullScreen={{ value: block.illustrationId, onPick: (illustrationId) => set({ illustrationId }) }}
        onPlace={(id) => {
          if (pictures.length < MAX_PICTURES) set({ pictures: [...pictures, newPicture(id)] });
          // Straight to where it can be moved (small screens keep the preview folded away).
          setShowStill(true);
        }}
      />
    </li>
  );
}

/** Drops keys that were cleared, so a saved block only holds what was chosen. */
function clean(b: ScriptBlock): ScriptBlock {
  return Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)) as ScriptBlock;
}

function nameOfBackground(b: ScriptBlock, catalog: VisualCatalog): string {
  const list = b.background!.kind === "location" ? catalog.locations : catalog.backgrounds;
  return list.find((x) => x.id === b.background!.id)?.name ?? "deleted";
}

/** A text box that grows with what is written. */
function BlockText({ value, label, placeholder, italic, onChange, onNext }: { value: string; label: string; placeholder: string; italic: boolean; onChange: (v: string) => void; onNext: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  const left = MAX_BLOCK_TEXT - value.length;
  return (
    <div>
      <textarea
        ref={ref}
        rows={2}
        value={value}
        maxLength={MAX_BLOCK_TEXT}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onNext();
          }
        }}
        className={cn(
          "block w-full resize-none overflow-hidden rounded-xl border border-line bg-bg-elevated/50 px-3.5 py-2.5 text-base leading-relaxed text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25 sm:text-[15px]",
          italic && "italic",
        )}
      />
      {left <= 200 && <p className="mt-1 text-right text-[11px] text-ink-faint">{left ? `${left} characters left. Long lines read better split into two blocks.` : "This block is full. Continue in a new one."}</p>}
    </div>
  );
}

function IconButton({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn("grid h-9 w-9 place-items-center rounded-lg text-ink-muted transition hover:bg-line hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent sm:h-8 sm:w-8", danger && "hover:bg-danger/15 hover:text-danger")}
    >
      {children}
    </button>
  );
}

function Extra({ icon, active, onClick, onClear, clearLabel, children }: { icon: React.ReactNode; active: boolean; onClick: () => void; onClear?: () => void; clearLabel: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex max-w-full items-center rounded-full border text-xs", active ? "border-violet/40 bg-violet/10 text-ink" : "border-line text-ink-muted hover:border-line-strong hover:text-ink")}>
      <button type="button" onClick={onClick} className="inline-flex min-w-0 items-center gap-1.5 px-3 py-1.5">
        {icon}
        <span className="truncate">{children}</span>
      </button>
      {onClear && (
        <button type="button" onClick={onClear} aria-label={clearLabel} title={clearLabel} className="mr-1 rounded-full p-1 text-ink-muted hover:bg-line hover:text-ink">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}
