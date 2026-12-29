"use client";

import Link from "next/link";
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, CloudOff, Copy, Eye, FileInput, ImageIcon, Loader2, Move, Play, Plus, Trash2 } from "lucide-react";
import { AssetImage } from "@/components/ui/asset-image";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { ThemePicker } from "@/components/scene/sprite-controls";
import { useUnsavedGuard } from "@/components/forms/use-unsaved-guard";
import { saveObjectToLibraryAction } from "@/lib/assets/actions";
import type { AudioAsset, DialogueAudio, SceneAudioCatalog } from "@/lib/audio/schemas";
import type { UserSettings } from "@/lib/data/types";
import type { ScriptAssets } from "@/lib/scripts/catalog";
import { addPicture, removePicture, updatePicture } from "@/lib/scripts/arrange";
import { compileScript, lineIndexOf, resolveScenery, type CompiledBlock, type DialogueAudioMap } from "@/lib/scripts/compile";
import {
  BLOCK_TYPES,
  copyBlock,
  charactersInScript,
  copyScene,
  DEFAULT_PLAYER_NAME,
  countBlocks,
  MAX_BLOCKS,
  MAX_SCENES,
  newBlock,
  newScene,
  withNames,
  type BlockType,
  type Script,
  type ScriptContent,
  type ScriptInput,
  type ScriptScene,
} from "@/lib/scripts/format";
import { undoImport, type ImportResult } from "@/lib/scripts/import";
import { cn } from "@/lib/utils/cn";
import { catalogIllustration, withCharacters, type VisualCatalog } from "@/lib/visuals/catalog";
import { BLOCK_ICON, BlockCard, type BlockActions } from "./block-card";
import { ImportDialog } from "./import-dialog";
import { BackgroundPicker } from "./pickers";
import { newerSaved } from "./saved-scripts";
import { SceneArranger, SceneEditorView } from "./scene-arranger";
import { SceneSound } from "./scene-sound";
import { ScriptPlayer } from "./script-player";
import { StoryCast } from "./story-cast";
import { ThumbnailEditor } from "./thumbnail-editor";
import { clearBackup, readBackup, useAutosave, type SaveStatus } from "./use-autosave";
import { useSceneUploads, type AddFiles } from "./use-scene-uploads";

type Doc = ScriptInput;
type Undo = { label: string; apply: (d: Doc) => Doc; /** How long the notice stays. */ ms?: number };

const NOTICE_MS = 9_000;

/** The scene's name as shown to people (names may be left empty). */
const nameOfScene = (scenes: ScriptScene[], i: number) => scenes[i]?.name.trim() || `Scene ${i + 1}`;

/**
 * The script editor: a story written block by block, top to bottom, like a
 * document. Changes save by themselves. The preview next to the script and
 * the full-screen one use the real player's scene and the unsaved script.
 */
export function ScriptEditor({ script, assets, settings }: { script: Script; assets: ScriptAssets; settings: UserSettings }) {
  const router = useRouter();
  const { scenario } = assets;
  // Images and sounds added in this visit join what the page loaded. Objects of a scene stay known after they are taken off it, so that undo finds them.
  const [objects, setObjects] = useState<VisualCatalog["illustrations"]>([]);
  const [sounds, setSounds] = useState<SceneAudioCatalog["assets"]>({});
  const [loaded, setLoaded] = useState(assets.catalog);
  if (loaded !== assets.catalog) {
    setLoaded(assets.catalog);
    const known = new Set(objects.map((o) => o.id));
    setObjects([...objects, ...loaded.illustrations.filter((i) => i.inLibrary === false && !known.has(i.id))]);
  }
  const everything = useMemo<VisualCatalog>(() => {
    const base = assets.catalog;
    const mine = new Map(objects.map((o) => [o.id, o]));
    const known = new Set(base.illustrations.map((i) => i.id));
    return {
      ...base,
      illustrations: [...base.illustrations.map((i) => (mine.get(i.id)?.inLibrary ? { ...i, inLibrary: true } : i)), ...objects.filter((o) => !known.has(o.id))],
      ...(Object.keys(sounds).length ? { audio: { locations: base.audio?.locations ?? {}, assets: { ...base.audio?.assets, ...sounds } } } : {}),
    };
  }, [assets.catalog, objects, sounds]);
  const addSound = useCallback((a: AudioAsset) => setSounds((m) => (m[a.id] ? m : { ...m, [a.id]: { id: a.id, name: a.name, storagePath: a.storagePath } })), []);
  // Recordings uploaded in this visit join the ones the script already used.
  const [uploadedAudio, setUploadedAudio] = useState<DialogueAudioMap>({});
  const dialogueAudio = useMemo(() => ({ ...assets.dialogueAudio, ...uploadedAudio }), [assets.dialogueAudio, uploadedAudio]);
  const addDialogueAudio = useCallback((a: DialogueAudio) => setUploadedAudio((m) => ({ ...m, [a.id]: a })), []);

  // Back/forward can restore this page as it was before the last save; start from what was saved instead.
  const [start] = useState(() => {
    const newer = newerSaved(script.id, script.revision);
    return newer ?? { revision: script.revision, value: { title: script.title, description: script.description, playerName: script.playerName, content: script.content } satisfies Doc };
  });
  const [doc, setDoc] = useState<Doc>(start.value);
  const [sceneId, setSceneId] = useState(start.value.content.scenes[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [limit, setLimit] = useState<string | null>(null);
  const [backup, setBackup] = useState<Doc | null>(null);
  const [arranging, setArranging] = useState(false);
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const focusNext = useRef<string | null>(null);

  const scenes = doc.content.scenes;
  const sceneIndex = Math.max(0, scenes.findIndex((s) => s.id === sceneId));
  const scene = scenes[sceneIndex];
  const playerName = doc.playerName.trim() || DEFAULT_PLAYER_NAME;

  // The characters chosen for the story, then anyone else its script already uses. Others only show up when they are added.
  const { cast } = doc.content;
  const castIds = useMemo(() => {
    const known = new Set(everything.characters.map((c) => c.id));
    return (cast ?? assets.castIds).filter((id) => known.has(id));
  }, [cast, assets.castIds, everything]);
  const usedIds = useMemo(() => charactersInScript(doc.content).join(), [doc.content]);
  const catalog = useMemo(() => withCharacters(everything, [...castIds, ...usedIds.split(",")]), [everything, castIds, usedIds]);

  const docRef = useRef(doc);
  const catalogRef = useRef(catalog);
  const audioRef = useRef(dialogueAudio);
  useEffect(() => {
    docRef.current = doc;
    catalogRef.current = catalog;
    audioRef.current = dialogueAudio;
  });
  const toInput = useCallback((): ScriptInput => ({ ...docRef.current, content: withNames(docRef.current.content, catalogRef.current.characters) }), []);
  const { status, saveNow, keepMine } = useAutosave({ scriptId: script.id, initialRevision: start.revision, doc, toInput });

  // Work an earlier visit couldn't save (closed tab, no connection): bring it back.
  useEffect(() => {
    const t = setTimeout(() => {
      const b = readBackup(script.id);
      if (!b) return;
      if (JSON.stringify(b.value) === JSON.stringify(start.value)) clearBackup(script.id);
      else if (b.revision === start.revision) {
        const before = start.value;
        setDoc(b.value);
        setSceneId((id) => (b.value.content.scenes.some((s) => s.id === id) ? id : b.value.content.scenes[0].id));
        setUndo({ label: "Restored changes that hadn’t been saved last time.", apply: () => before });
      } else setBackup(b.value);
    }, 0);
    return () => clearTimeout(t);
  }, [script.id, start]);

  // New characters, images or backgrounds made in another tab show up when this one gets focus again.
  useEffect(() => {
    let last = 0;
    const onFocus = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 3_000) return;
      last = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [router]);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), undo.ms ?? NOTICE_MS);
    return () => clearTimeout(t);
  }, [undo]);

  // ---- what it looks like --------------------------------------------------
  const shown = useDeferredValue(doc);
  const shownName = shown.playerName.trim() || DEFAULT_PLAYER_NAME;
  const compiled = useMemo(() => compileScript(shown.content, catalog, shownName, dialogueAudio), [shown.content, catalog, shownName, dialogueAudio]);
  const byBlock = useMemo(() => new Map(compiled.blocks.map((b) => [b.blockId, b])), [compiled]);
  const problems = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of compiled.problems) {
      const key = p.blockId ?? p.sceneId;
      m.set(key, [...new Set([...(m.get(key) ?? []), p.message])]);
    }
    return m;
  }, [compiled]);

  // ---- changing the script -------------------------------------------------
  const editScenes = useCallback((change: (scenes: ScriptScene[]) => ScriptScene[]) => {
    setDoc((d) => ({ ...d, content: { ...d.content, scenes: change(d.content.scenes) } }));
  }, []);
  const editScene = useCallback((id: string, change: (s: ScriptScene) => ScriptScene) => editScenes((all) => all.map((s) => (s.id === id ? change(s) : s))), [editScenes]);

  const roomFor = useCallback((blocks: number, newScenes = 0) => {
    const c = docRef.current.content;
    const message =
      countBlocks(c) + blocks > MAX_BLOCKS
        ? `A story can have up to ${MAX_BLOCKS.toLocaleString("en")} blocks. Continue it in a new story.`
        : c.scenes.length + newScenes > MAX_SCENES
          ? `A story can have up to ${MAX_SCENES} scenes. Continue it in a new story.`
          : null;
    setLimit(message);
    return !message;
  }, []);

  /** Who probably speaks next: in a conversation the other person, otherwise whoever spoke last. */
  const speakerFor = useCallback(
    (s: ScriptScene, index: number): string | undefined => {
      const known = new Set(castIds);
      const before = s.blocks
        .slice(0, index)
        .filter((b) => b.type === "dialogue" && b.characterId && known.has(b.characterId))
        .map((b) => b.characterId!);
      const last = before.at(-1);
      return before.findLast((id) => id !== last) ?? last ?? castIds[0];
    },
    [castIds],
  );

  const insert = useCallback(
    (id: string, index: number, type: BlockType) => {
      if (!roomFor(1)) return;
      const s = docRef.current.content.scenes.find((x) => x.id === id);
      if (!s) return;
      const block = newBlock(type, type === "dialogue" ? speakerFor(s, index) : undefined);
      editScene(id, (x) => ({ ...x, blocks: x.blocks.toSpliced(index, 0, block) }));
      setInsertAt(null);
      setSelectedId(block.id);
      focusNext.current = block.id;
    },
    [editScene, roomFor, speakerFor],
  );

  // Put the cursor in a block that was just added.
  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-block="${id}"] textarea`);
    if (!el) return;
    focusNext.current = null;
    el.focus({ preventScroll: true });
    el.closest("li")?.scrollIntoView({ block: "nearest", behavior: settings.reduceMotion ? "auto" : "smooth" });
  }, [doc, settings.reduceMotion]);

  const openPreview = useCallback((blockId: string | null) => {
    (document.activeElement as HTMLElement | null)?.blur();
    const d = docRef.current;
    setPreviewAt(lineIndexOf(compileScript(d.content, catalogRef.current, d.playerName.trim() || DEFAULT_PLAYER_NAME, audioRef.current), blockId));
  }, []);

  const actions = useMemo<BlockActions>(() => {
    const find = (blockId: string) => {
      for (const s of docRef.current.content.scenes) {
        const index = s.blocks.findIndex((b) => b.id === blockId);
        if (index >= 0) return { scene: s, index, block: s.blocks[index] };
      }
      return null;
    };
    return {
      select: setSelectedId,
      update: (blockId, change) => editScenes((all) => all.map((s) => (s.blocks.some((b) => b.id === blockId) ? { ...s, blocks: s.blocks.map((b) => (b.id === blockId ? change(b) : b)) } : s))),
      duplicate: (blockId) => {
        const at = find(blockId);
        if (!at || !roomFor(1)) return;
        const copy = copyBlock(at.block);
        editScene(at.scene.id, (s) => ({ ...s, blocks: s.blocks.toSpliced(at.index + 1, 0, copy) }));
        setSelectedId(copy.id);
      },
      remove: (blockId) => {
        const at = find(blockId);
        if (!at) return;
        editScene(at.scene.id, (s) => ({ ...s, blocks: s.blocks.filter((b) => b.id !== blockId) }));
        setUndo({ label: "Block deleted.", apply: (d) => withScene(d, at.scene.id, (s) => (s.blocks.some((b) => b.id === blockId) ? s : { ...s, blocks: s.blocks.toSpliced(at.index, 0, at.block) })) });
      },
      move: (blockId, by) => {
        const at = find(blockId);
        if (at) editScene(at.scene.id, (s) => ({ ...s, blocks: moved(s.blocks, at.index, at.index + by) }));
      },
      moveToScene: (blockId, to) => {
        const at = find(blockId);
        if (!at) return;
        editScenes((all) => all.map((s) => (s.id === at.scene.id ? { ...s, blocks: s.blocks.filter((b) => b.id !== blockId) } : s.id === to ? { ...s, blocks: [...s.blocks, at.block] } : s)));
        const i = docRef.current.content.scenes.findIndex((s) => s.id === to);
        setUndo({
          label: `Moved to the end of ${nameOfScene(docRef.current.content.scenes, i)}.`,
          apply: (d) => {
            const without = { ...d, content: { ...d.content, scenes: d.content.scenes.map((s) => ({ ...s, blocks: s.blocks.filter((b) => b.id !== blockId) })) } };
            return withScene(without, at.scene.id, (s) => ({ ...s, blocks: s.blocks.toSpliced(at.index, 0, at.block) }));
          },
        });
      },
      previewFrom: openPreview,
      addAfter: (blockId, type) => {
        const at = find(blockId);
        if (at) insert(at.scene.id, at.index + 1, type);
      },
      defaultSpeaker: (blockId) => {
        const at = find(blockId);
        return at ? speakerFor(at.scene, at.index) : undefined;
      },
    };
  }, [editScene, editScenes, insert, openPreview, roomFor, speakerFor]);

  /** Moving and resizing on the preview. Changes that throw something away can be undone. */
  const arrange = useCallback(
    (change: (s: ScriptScene) => ScriptScene, undoLabel?: string) => {
      const before = docRef.current.content.scenes.find((s) => s.id === scene.id);
      editScene(scene.id, change);
      if (before && undoLabel) setUndo({ label: undoLabel, apply: (d) => (d.content.scenes.some((s) => s.id === before.id) ? withScene(d, before.id, (s) => restoreArrangement(s, before)) : d) });
    },
    [editScene, scene.id],
  );

  /** An image that was pasted, dropped or uploaded has been stored: put it on its scene. */
  const { uploads, add: addFiles, retry, dismiss } = useSceneUploads(everything.illustrations, (u, art) => {
    setObjects((list) => [...list.filter((o) => o.id !== art.id), { ...catalogIllustration(art), aspect: u.aspect }]);
    const at = docRef.current.content.scenes.findIndex((s) => s.id === u.sceneId);
    const before = docRef.current.content.scenes[at];
    if (!before) return;
    const { replaces } = u;
    if (replaces) editScene(before.id, (s) => updatePicture(s, replaces, { illustrationId: art.id, characterId: undefined, ratio: undefined }));
    else editScene(before.id, (s) => addPicture(s, { id: u.id, illustrationId: art.id, x: u.x, y: u.y, height: u.height }, "scene", ""));
    setUndo({
      label: replaces ? "The image was replaced." : `“${art.name}” is on ${nameOfScene(docRef.current.content.scenes, at)}.`,
      apply: (d) => (d.content.scenes.some((s) => s.id === before.id) ? withScene(d, before.id, (s) => (replaces ? restoreArrangement(s, before) : removePicture(s, u.id))) : d),
    });
  });
  useUnsavedGuard(uploads.some((u) => !u.error));
  const saveToLibrary = useCallback(
    async (id: string) => {
      const res = await saveObjectToLibraryAction(id).catch(() => ({ ok: false as const, error: "Can’t reach the server. Check your connection and try again." }));
      if (!res.ok) return res.error;
      const art = catalogRef.current.illustrations.find((i) => i.id === id);
      if (art) setObjects((list) => [...list.filter((o) => o.id !== id), { ...art, inLibrary: true }]);
      return null;
    },
    [],
  );

  /** Adds an imported script. Characters it brings in join the story's characters. */
  const addImport = (result: ImportResult, label: string) => {
    const before = docRef.current.content.cast;
    const inCast = new Set(castIds);
    const joined = charactersInScript({ scenes: result.content.scenes.map((s) => ({ ...s, blocks: s.blocks.filter((b) => result.blockIds.has(b.id)) })), names: {} }).filter((id) => !inCast.has(id));
    setDoc((d) => ({ ...d, content: { ...result.content, ...(joined.length ? { cast: [...castIds, ...joined] } : {}) } }));
    openScene(result.sceneId);
    setLimit(null);
    setUndo({
      label,
      ms: 30_000,
      apply: (d) => {
        const { cast: now, ...content } = undoImport(d.content, result);
        const cast = joined.length ? before : now;
        return { ...d, content: { ...content, ...(cast ? { cast } : {}) } };
      },
    });
  };

  const openScene = (id: string) => {
    setSceneId(id);
    setSelectedId(null);
    setInsertAt(null);
  };
  const addScene = () => {
    if (!roomFor(0, 1)) return;
    const s = newScene(`Scene ${scenes.length + 1}`);
    editScenes((all) => [...all, s]);
    openScene(s.id);
  };

  // ---- drag and drop -------------------------------------------------------
  const dndId = useId();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    editScene(scene.id, (s) => ({ ...s, blocks: moved(s.blocks, s.blocks.findIndex((b) => b.id === active.id), s.blocks.findIndex((b) => b.id === over.id)) }));
  };

  // The same lists until they really change: a new one would draw every block again on every key press.
  const idList = scene.blocks.map((b) => b.id).join();
  const blockIds = useMemo(() => (idList ? idList.split(",") : []), [idList]);
  const otherList = JSON.stringify(scenes.map((s, k) => ({ id: s.id, name: nameOfScene(scenes, k) })).filter((s) => s.id !== scene.id));
  const otherScenes = useMemo<{ id: string; name: string }[]>(() => JSON.parse(otherList), [otherList]);

  const selected = scene.blocks.find((b) => b.id === selectedId) ?? null;
  const opening = useMemo(() => openingOf(shown.content, sceneIndex, catalog), [shown.content, sceneIndex, catalog]);
  // A scene without blocks can be arranged too: its objects show from the first block on.
  const stillBlock = scene.blocks.length ? byBlock.get(selected?.id ?? scene.blocks.at(-1)!.id) : opening;
  const previousScene = scenes[sceneIndex - 1];
  const previousName = sceneIndex > 0 ? nameOfScene(scenes, sceneIndex - 1) : "";
  const canvas = useMemo(
    () =>
      stillBlock
        ? {
            block: stillBlock,
            blockNumber: scene.blocks.findIndex((b) => b.id === stillBlock.blockId) + 1,
            scene,
            previous: previousScene ? { name: previousName, scene: previousScene } : null,
            catalog,
            fontScale: settings.dialogueFontScale,
          }
        : null,
    [stillBlock, scene, previousScene, previousName, catalog, settings.dialogueFontScale],
  );
  const addHere = useCallback<AddFiles>((files, opts) => addFiles(scene.id, files, { ...opts, taken: docRef.current.content.scenes.find((s) => s.id === scene.id)?.pictures }), [addFiles, scene.id]);
  const uploading = useMemo(() => uploads.filter((u) => u.sceneId === scene.id), [uploads, scene.id]);
  const previewing = previewAt !== null;
  const still = useMemo(
    () =>
      canvas ? (
        <SceneArranger
          key={canvas.scene.id}
          {...canvas}
          onEdit={arrange}
          uploads={uploading}
          onAddFiles={addHere}
          onRetry={retry}
          onDismiss={dismiss}
          onSaveToLibrary={saveToLibrary}
          busy={previewing}
          onEnlarge={() => setArranging(true)}
        />
      ) : null,
    [canvas, arrange, uploading, addHere, retry, dismiss, saveToLibrary, previewing],
  );
  const starting = { name: opening.stage.locationName ?? opening.stage.background.name ?? "No background", src: opening.stage.background.src };

  const play = async () => {
    setLeaving(true);
    if (await saveNow()) router.push(`/play/${script.id}?from=start`);
    else setLeaving(false);
  };

  return (
    <div data-testid="script-editor">
      {/* Always in reach: where you are, whether it's saved, preview and play. */}
      <div className="sticky top-[57px] z-20 -mx-4 mb-6 border-b border-line bg-bg/85 px-4 py-2.5 backdrop-blur-xl sm:-mx-8 sm:px-8 lg:top-0">
        <div className="mx-auto flex max-w-6xl items-center gap-2">
          <Link href="/stories" className="inline-flex shrink-0 items-center gap-1 rounded-lg py-1.5 pr-2 text-sm text-ink-muted hover:text-ink" aria-label="Your stories">
            <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Stories</span>
          </Link>
          <p className="hidden min-w-0 flex-1 truncate font-display text-base font-semibold text-ink md:block">{doc.title.trim() || "Untitled story"}</p>
          <span className="flex-1 md:hidden" />
          <SaveBadge status={status} onRetry={saveNow} />
          <Button variant="secondary" size="sm" icon={<Eye className="h-4 w-4" />} onClick={() => openPreview(selected?.id ?? scene.blocks[0]?.id ?? null)} disabled={!countBlocks(doc.content)}>
            Preview
          </Button>
          <Button size="sm" icon={leaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} onClick={play} disabled={leaving}>
            Play
          </Button>
        </div>
      </div>

      {status.kind === "conflict" && (
        <Notice>
          <p>This story was also changed in another tab or on another device. Which version do you want to keep?</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void keepMine()}>
              Keep this version
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                clearBackup(script.id);
                window.location.reload();
              }}
            >
              Load the other version
            </Button>
          </div>
        </Notice>
      )}
      {backup && (
        <Notice>
          <p>This browser has changes from an earlier visit that were never saved, but the story has been edited since. Use those changes instead of what you see here?</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const before = doc;
                setDoc(backup);
                openScene(backup.content.scenes[0].id);
                setBackup(null);
                setUndo({ label: "Earlier changes restored.", apply: () => before });
              }}
            >
              Use the earlier changes
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                clearBackup(script.id);
                setBackup(null);
              }}
            >
              Discard them
            </Button>
          </div>
        </Notice>
      )}

      <Panel className="mb-6 grid gap-4 p-4 sm:p-6 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-6">
        <h1 className="sr-only">Edit story</h1>
        <ThumbnailEditor scriptId={script.id} initialPath={script.thumbnailPath} />
        <div className="grid min-w-0 content-start gap-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_14rem]">
            <Field label="Story title" htmlFor="story-title">
              <Input id="story-title" value={doc.title} maxLength={120} placeholder="Untitled story" onChange={(e) => setDoc((d) => ({ ...d, title: e.target.value }))} className="font-display text-lg" />
            </Field>
            <Field label="Player's name" htmlFor="story-player">
              <Input id="story-player" value={doc.playerName} maxLength={40} placeholder={DEFAULT_PLAYER_NAME} onChange={(e) => setDoc((d) => ({ ...d, playerName: e.target.value }))} />
            </Field>
          </div>
          <Field label="Description" htmlFor="story-description">
            <Textarea id="story-description" value={doc.description} maxLength={1000} rows={2} placeholder="What is this story about? (optional)" onChange={(e) => setDoc((d) => ({ ...d, description: e.target.value }))} className="!min-h-0" />
          </Field>
          <StoryCast characters={everything.characters} castIds={castIds} onChange={(ids) => setDoc((d) => ({ ...d, content: { ...d.content, cast: ids } }))} />
          {scenario?.protagonistName && playerName === DEFAULT_PLAYER_NAME && scenario.protagonistName !== playerName && (
            <button type="button" className="justify-self-start text-xs text-accent hover:underline" onClick={() => setDoc((d) => ({ ...d, playerName: scenario.protagonistName!.slice(0, 40) }))}>
              Call the player {scenario.protagonistName}
            </button>
          )}
          <details className="group text-sm" data-testid="story-theme">
            <summary className="w-fit cursor-pointer text-xs text-ink-muted hover:text-ink">Dialogue box look</summary>
            <div className="mt-3">
              <ThemePicker
                label="Dialogue box of this story"
                inheritLabel="Default"
                value={doc.content.theme ?? null}
                onChange={(theme) =>
                  setDoc((d) => {
                    const { theme: _t, ...content } = d.content;
                    void _t;
                    return { ...d, content: { ...content, ...(theme ? { theme } : {}) } };
                  })
                }
              />
            </div>
          </details>
        </div>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="font-display text-xl font-semibold text-ink">Script</h2>
            <Button variant="secondary" size="sm" icon={<FileInput className="h-4 w-4 text-accent" />} onClick={() => setImporting(true)}>
              Import Script
            </Button>
          </div>
          <nav aria-label="Scenes" className="mb-4 flex items-center gap-2 overflow-x-auto pb-1.5" data-testid="scene-tabs">
            {scenes.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => openScene(s.id)}
                aria-current={s.id === scene.id ? "true" : undefined}
                className={cn(
                  "inline-flex max-w-[14rem] shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm transition",
                  s.id === scene.id ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                <span className="truncate">{nameOfScene(scenes, i)}</span>
                <span className="text-[11px] tabular-nums text-ink-faint">{s.blocks.length}</span>
                {(problems.has(s.id) || s.blocks.some((b) => problems.has(b.id))) && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-gold" aria-label="Something to check in this scene" />}
              </button>
            ))}
            <Button variant="ghost" size="sm" className="shrink-0" icon={<Plus className="h-4 w-4" />} onClick={addScene}>
              Add scene
            </Button>
          </nav>

          <SceneHeader
            key={scene.id}
            scene={scene}
            index={sceneIndex}
            total={scenes.length}
            catalog={catalog}
            starting={starting}
            problems={problems.get(scene.id) ?? []}
            onChange={(change) => editScene(scene.id, change)}
            onMove={(by) => editScenes((all) => moved(all, sceneIndex, sceneIndex + by))}
            onPreview={() => openPreview(scene.blocks[0]?.id ?? null)}
            onSound={addSound}
            onArrange={() => {
              setSelectedId((id) => (scene.blocks.some((b) => b.id === id) ? id : (scene.blocks[0]?.id ?? null)));
              setArranging(true);
            }}
            onDuplicate={() => {
              if (!roomFor(scene.blocks.length, 1)) return;
              const copy = copyScene({ ...scene, name: nameOfScene(scenes, sceneIndex) });
              editScenes((all) => all.toSpliced(sceneIndex + 1, 0, copy));
              openScene(copy.id);
            }}
            onDelete={() => {
              const gone = scene;
              const at = sceneIndex;
              editScenes((all) => all.filter((s) => s.id !== gone.id));
              openScene((scenes[at + 1] ?? scenes[at - 1]).id);
              setUndo({
                label: "Scene deleted.",
                apply: (d) => (d.content.scenes.some((s) => s.id === gone.id) ? d : { ...d, content: { ...d.content, scenes: d.content.scenes.toSpliced(at, 0, gone) } }),
              });
            }}
          />


          {scene.blocks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line-strong px-6 py-8 text-center">
              <p className="font-display text-lg text-ink">Write the first line of {nameOfScene(scenes, sceneIndex)}</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">Add a block below. The story plays the blocks from top to bottom, one click at a time.</p>
              <p className="mt-4 text-sm text-ink-muted">
                Already have a script?{" "}
                <button type="button" onClick={() => setImporting(true)} className="text-accent hover:underline">
                  Paste it all at once
                </button>
              </p>
            </div>
          ) : (
            <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={blockIds} strategy={verticalListSortingStrategy}>
                <ol className="grid" data-testid="blocks">
                  {scene.blocks.map((b, i) => (
                    <Fragment key={b.id}>
                      <InsertRow sceneId={scene.id} index={i} open={insertAt === i} onOpen={setInsertAt} onAdd={insert} />
                      <BlockCard
                        block={b}
                        index={i}
                        total={scene.blocks.length}
                        selected={b.id === selectedId}
                        catalog={catalog}
                        castIds={castIds}
                        names={doc.content.names}
                        playerName={playerName}
                        compiled={byBlock.get(b.id)}
                        problems={problems.get(b.id) ?? NONE}
                        otherScenes={otherScenes}
                        dialogueAudio={dialogueAudio}
                        onAudioUploaded={addDialogueAudio}
                        actions={actions}
                        still={still}
                      />
                    </Fragment>
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          )}

          <div className="mt-4 grid gap-2 sm:grid-cols-3" data-testid="add-block">
            {BLOCK_TYPES.map((t) => {
              const Icon = BLOCK_ICON[t.value];
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => insert(scene.id, scene.blocks.length, t.value)}
                  className="vn-panel flex items-center gap-3 rounded-2xl px-4 py-3 text-left transition hover:-translate-y-px hover:border-accent/50 sm:px-3 2xl:px-4"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{t.label}</span>
                    <span className="block text-xs text-ink-muted sm:hidden 2xl:block">{t.hint}</span>
                  </span>
                  <Plus className="ml-auto h-4 w-4 shrink-0 text-ink-faint sm:hidden 2xl:block" aria-hidden />
                </button>
              );
            })}
          </div>
          <p className="mt-2 hidden text-xs text-ink-faint sm:block">Tip: press Ctrl + Enter (⌘ + Enter) while writing to add the next block.</p>
          {limit && (
            <p role="alert" className="mt-2 text-sm text-gold">
              {limit}
            </p>
          )}

          <div className="mt-6 flex justify-end border-t border-line pt-4">
            {scenes[sceneIndex + 1] ? (
              <Button variant="ghost" size="sm" onClick={() => openScene(scenes[sceneIndex + 1].id)}>
                Continues in {nameOfScene(scenes, sceneIndex + 1)} <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button variant="ghost" size="sm" icon={<Plus className="h-4 w-4" />} onClick={addScene}>
                Add another scene
              </Button>
            )}
          </div>
        </div>

        <aside className="hidden xl:block" aria-label="Scene preview">
          <div className="sticky top-20 grid gap-3" data-testid="side-preview">
            {still ?? (
              <div className="relative grid aspect-video place-items-center overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-violet/30 to-accent/20 text-sm text-ink-muted">
                {starting.src && <AssetImage src={starting.src} alt="" className="absolute inset-0 h-full w-full" fallback={<span />} />}
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">{selected ? `Block ${scene.blocks.indexOf(selected) + 1} as it will look` : scene.blocks.length ? "How the scene looks at its last block" : "How the scene starts"}</p>
              <Button variant="secondary" size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={() => openPreview(selected?.id ?? scene.blocks[0]?.id ?? null)} disabled={!scene.blocks.length}>
                Play from here
              </Button>
            </div>
          </div>
        </aside>
      </div>

      <ImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        content={doc.content}
        currentSceneId={scene.id}
        library={everything.characters}
        playerName={playerName}
        onImport={addImport}
      />

      {undo &&
        createPortal(
        <div role="status" className={cn("vn-panel fixed inset-x-4 z-[60] mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-full !bg-bg-elevated py-2 pl-5 pr-2 text-sm text-ink", arranging ? "top-16" : "bottom-24 lg:bottom-6")} data-testid="undo">
          {undo.label}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setDoc(undo.apply);
              setUndo(null);
            }}
          >
            Undo
          </Button>
        </div>,
        // Over the scene editor too, where its tools are at the bottom
        document.body,
      )}

      {arranging && canvas && (
        <SceneEditorView
          key={canvas.scene.id}
          {...canvas}
          onEdit={arrange}
          uploads={uploading}
          onAddFiles={addHere}
          onRetry={retry}
          onDismiss={dismiss}
          onSaveToLibrary={saveToLibrary}
          busy={previewing}
          sceneName={nameOfScene(scenes, sceneIndex)}
          onStep={setSelectedId}
          onPlay={() => openPreview(canvas.block.blockId)}
          onClose={() => setArranging(false)}
        />
      )}

      {previewAt !== null && (
        <PreviewOverlay
          doc={doc}
          catalog={catalog}
          playerName={playerName}
          settings={settings}
          dialogueAudio={dialogueAudio}
          startIndex={previewAt}
          onExit={(blockId) => {
            setPreviewAt(null);
            const at = blockId ? scenes.find((s) => s.blocks.some((b) => b.id === blockId)) : null;
            if (!at || !blockId) return;
            setSceneId(at.id);
            setSelectedId(blockId);
            requestAnimationFrame(() => document.querySelector(`[data-block="${blockId}"]`)?.scrollIntoView({ block: "center" }));
          }}
        />
      )}
    </div>
  );
}

const NONE: string[] = [];

function moved<T>(list: T[], from: number, to: number): T[] {
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Changes one scene of a document; if that scene is gone, the last one takes its place. */
function withScene(d: Doc, sceneId: string, change: (s: ScriptScene) => ScriptScene): Doc {
  const scenes = d.content.scenes;
  const i = scenes.findIndex((s) => s.id === sceneId);
  const at = i < 0 ? scenes.length - 1 : i;
  return { ...d, content: { ...d.content, scenes: scenes.map((s, k) => (k === at ? change(s) : s)) } };
}

/** Puts back where things stood and which illustrations were placed, without touching what was written since. */
function restoreArrangement(s: ScriptScene, before: ScriptScene): ScriptScene {
  const was = new Map(before.blocks.map((b) => [b.id, b]));
  const back = <T extends Pick<ScriptScene, "layout" | "pictures">>(now: T, then: Pick<ScriptScene, "layout" | "pictures">): T => {
    const { layout: _l, pictures: _p, ...rest } = now;
    void [_l, _p];
    return { ...(rest as T), ...(then.layout ? { layout: then.layout } : {}), ...(then.pictures ? { pictures: then.pictures } : {}) };
  };
  const { layers: _y, ...scene } = back(s, before);
  void _y;
  return {
    ...scene,
    ...(before.layers ? { layers: before.layers } : {}),
    blocks: s.blocks.map((b) => {
      const old = was.get(b.id);
      if (!old) return b;
      const { illustrationId: _i, onScreen: _o, leaves: _v, ...rest } = back(b, old);
      void [_i, _o, _v];
      return { ...rest, ...(old.illustrationId ? { illustrationId: old.illustrationId } : {}), ...(old.onScreen ? { onScreen: old.onScreen } : {}), ...(old.leaves ? { leaves: old.leaves } : {}) };
    }),
  };
}

const PROBE = newBlock("narration");

/** A scene before anything is said: its background, or whatever the story is showing by then, and its objects. */
function openingOf(content: ScriptContent, sceneIndex: number, catalog: VisualCatalog): CompiledBlock {
  const scene = content.scenes[Math.min(sceneIndex, content.scenes.length - 1)];
  // Compile up to here with one extra block, so this can never disagree with the player.
  const upTo = compileScript({ ...content, scenes: [...content.scenes.slice(0, sceneIndex), { ...scene, blocks: [PROBE] }] }, catalog, "");
  return upTo.blocks.at(-1)!;
}

function SceneHeader({
  scene,
  index,
  total,
  catalog,
  starting,
  problems,
  onChange,
  onMove,
  onPreview,
  onArrange,
  onDuplicate,
  onDelete,
  onSound,
}: {
  scene: ScriptScene;
  index: number;
  total: number;
  catalog: VisualCatalog;
  starting: { name: string; src: string | null };
  problems: string[];
  onChange: (change: (s: ScriptScene) => ScriptScene) => void;
  onMove: (by: -1 | 1) => void;
  onPreview: () => void;
  onArrange: () => void;
  onSound: (a: AudioAsset) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const chosen = scene.background ? resolveScenery(scene.background, catalog) : null;
  const icon = "h-4 w-4";
  return (
    <Panel className="mb-4 grid gap-3 p-4" data-testid="scene-header">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={scene.name}
          maxLength={80}
          placeholder={`Scene ${index + 1}`}
          aria-label="Scene name"
          onChange={(e) => onChange((s) => ({ ...s, name: e.target.value }))}
          className="h-10 min-w-0 flex-1 basis-40 font-display text-base"
        />
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" className="px-2.5" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Move scene earlier" title="Move scene earlier" icon={<ArrowLeft className={icon} />} />
          <Button variant="ghost" size="sm" className="px-2.5" onClick={() => onMove(1)} disabled={index === total - 1} aria-label="Move scene later" title="Move scene later" icon={<ArrowRight className={icon} />} />
          <Button variant="ghost" size="sm" className="px-2.5" onClick={onDuplicate} aria-label="Duplicate scene" title="Duplicate scene" icon={<Copy className={icon} />} />
          <ConfirmButton
            variant="ghost"
            className="px-2.5"
            disabled={total === 1}
            icon={<Trash2 className={icon} />}
            title={`Delete “${scene.name.trim() || `Scene ${index + 1}`}”?`}
            body={`The scene and its ${scene.blocks.length} block${scene.blocks.length === 1 ? "" : "s"} are removed from the story. You can undo this for a few seconds.`}
            confirmLabel="Delete scene"
            ariaLabel="Delete scene"
            onConfirm={onDelete}
          >
            {null}
          </ConfirmButton>
          <Button size="sm" icon={<Move className={icon} />} onClick={onArrange}>
            Edit scene
          </Button>
          <Button variant="secondary" size="sm" icon={<Eye className={icon} />} onClick={onPreview} disabled={!scene.blocks.length}>
            Preview scene
          </Button>
        </div>
      </div>
      <button type="button" onClick={() => setPicking(true)} className="flex items-center gap-3 rounded-xl border border-line p-2 text-left transition hover:border-accent/50" data-testid="scene-background">
        <AssetImage src={starting.src} alt="" className="h-12 w-20 shrink-0 rounded-lg" fallback={<span className="grid h-12 w-20 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-violet/40 to-accent/30 text-white/80"><ImageIcon className="h-4 w-4" /></span>} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-ink">{starting.name}</span>
          <span className="block text-xs text-ink-muted">{chosen ? "Background of this scene" : index === 0 ? (catalog.locations.length ? "The story’s first place, until you choose" : "Choose where this scene takes place") : "Carried on from the scene before"}</span>
        </span>
        <span className="pr-2 text-xs text-accent">Change</span>
      </button>
      <SceneSound
        sceneName={scene.name.trim() || `Scene ${index + 1}`}
        value={scene.audio}
        sounds={catalog.audio?.assets ?? {}}
        inherited={catalog.locations.length ? "Follows the place, or carries on from before" : index === 0 ? "None" : "Carries on from the scene before"}
        onUploaded={onSound}
        onChange={(audio) =>
          onChange((s) => {
            const { audio: _old, ...rest } = s;
            void _old;
            return audio ? { ...rest, audio } : rest;
          })
        }
      />
      {problems.map((p) => (
        <p key={p} className="flex items-start gap-1.5 text-xs text-gold" role="note">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {p}
        </p>
      ))}
      <BackgroundPicker
        open={picking}
        onClose={() => setPicking(false)}
        catalog={catalog}
        value={scene.background}
        clearLabel={index === 0 ? (catalog.locations.length ? "Start at the story’s first place" : "No background") : "Carry on from the scene before"}
        onPick={(background) =>
          onChange((s) => {
            const { background: _old, ...rest } = s;
            void _old;
            return background ? { ...rest, background } : rest;
          })
        }
      />
    </Panel>
  );
}

type InsertRowProps = { sceneId: string; index: number; open: boolean; onOpen: (index: number | null) => void; onAdd: (sceneId: string, index: number, type: BlockType) => void };

/** The "add here" line above a block. */
const InsertRow = memo(function InsertRow({ sceneId, index, open, onOpen, onAdd }: InsertRowProps) {
  return (
      <li className={cn("group/insert flex min-h-5 items-center gap-2 py-0.5", index === 0 && !open && "-mt-1")} data-testid="insert-row">
        <span className="h-px flex-1 bg-line opacity-0 transition group-focus-within/insert:opacity-100 group-hover/insert:opacity-100" />
        {open ? (
          <span className="flex flex-wrap justify-center gap-1.5 py-1.5">
            {BLOCK_TYPES.map((t) => (
              <Button key={t.value} size="sm" variant="secondary" onClick={() => onAdd(sceneId, index, t.value)}>
                {t.short}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => onOpen(null)}>
              Cancel
            </Button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => onOpen(index)}
            aria-label="Add a block here"
            title="Add a block here"
            className="grid h-6 w-6 place-items-center rounded-full border border-line text-ink-faint transition hover:border-accent hover:text-accent focus-visible:opacity-100 lg:opacity-0 lg:group-hover/insert:opacity-100"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
        <span className="h-px flex-1 bg-line opacity-0 transition group-focus-within/insert:opacity-100 group-hover/insert:opacity-100" />
      </li>
  );
});

function SaveBadge({ status, onRetry }: { status: SaveStatus; onRetry: () => Promise<boolean> }) {
  const base = "inline-flex items-center gap-1.5 text-xs";
  return (
    <span role="status" aria-live="polite" data-testid="save-status" data-state={status.kind} className="shrink-0">
      {status.kind === "saved" && (
        <span className={cn(base, "text-ink-muted")}>
          <Check className="h-3.5 w-3.5 text-success" /> Saved
        </span>
      )}
      {status.kind === "saving" && (
        <span className={cn(base, "text-ink-muted")}>
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
        </span>
      )}
      {status.kind === "error" && (
        <button type="button" onClick={() => void onRetry()} className={cn(base, "text-danger")} title={status.message}>
          <CloudOff className="h-3.5 w-3.5" /> Not saved. Retry
        </button>
      )}
      {status.kind === "conflict" && (
        <span className={cn(base, "text-gold")}>
          <AlertTriangle className="h-3.5 w-3.5" /> Changed elsewhere
        </span>
      )}
    </span>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="mb-4 grid gap-3 rounded-2xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm text-ink">
      {children}
    </div>
  );
}

/** The real player over the editor, playing the script as it is right now. */
function PreviewOverlay({
  doc,
  catalog,
  playerName,
  settings,
  dialogueAudio,
  startIndex,
  onExit,
}: {
  doc: Doc;
  catalog: VisualCatalog;
  playerName: string;
  settings: UserSettings;
  dialogueAudio: DialogueAudioMap;
  startIndex: number;
  onExit: (blockId: string | null) => void;
}) {
  const compiled = useMemo(() => compileScript(doc.content, catalog, playerName, dialogueAudio), [doc.content, catalog, playerName, dialogueAudio]);
  const preview = useMemo(() => ({ onExit }), [onExit]);
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
  // Outside the page's own layers, so the site's navigation can't cover it.
  return createPortal(
    <div role="region" aria-label="Preview" className="fixed inset-0 z-50 overflow-y-auto bg-bg" data-testid="preview">
      <ScriptPlayer
        title={doc.title.trim() || "Untitled story"}
        compiled={compiled}
        sceneNames={doc.content.scenes.map((s) => s.name.trim())}
        playerName={playerName}
        settings={settings}
        startIndex={startIndex}
        preview={preview}
      />
    </div>,
    document.body,
  );
}
