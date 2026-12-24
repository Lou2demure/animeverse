import { playBuiltinSound } from "./builtin-sounds";
import {
  DEFAULT_AUDIO_SETTINGS,
  audioSettingsSchema,
  channelVolume,
  clamp01,
  uiSoundFor,
  type AudioChannel,
  type AudioSettings,
  type PlayableSound,
  type ResolvedSceneAudio,
  type UiSoundEvent,
} from "./schemas";

/**
 * The audio engine: one per browser tab (a singleton), so a sound can never
 * play twice. Browser only.
 *
 *   music      one track at a time. Same track again: it just carries on.
 *              Another track: the old one fades out while the new one fades in.
 *   ambience   any number of environmental sounds per scene. Looping ones
 *              fade in and out as scenes change; one-shots (a door, a phone)
 *              play once when the scene starts.
 *   interface  short sounds for clicks, menus, choices, saving and loading,
 *              rate-limited so they never pile up.
 *   preview    one sound at a time, for the library and settings.
 *   dialogue   the recording or short clip a creator attached to a text
 *              block. One at a time; each visit of a block plays once (a
 *              re-render never restarts it). It replaces the automatic
 *              character voice for that block.
 *
 * Volumes follow the player's settings immediately. A channel whose volume is
 * 0 (muted, turned off) is paused and resumes where it was.
 *
 * Autoplay: browsers only allow sound after the user has interacted with the
 * page. Until then requests are remembered, not retried; the first click,
 * tap or key press starts them. If the browser still refuses, the status
 * becomes "blocked" and the player shows an "Enable sound" button. Nothing
 * retries on its own.
 */

export type AudioStatus = "locked" | "ready" | "blocked";

export type AudioSnapshot = {
  settings: AudioSettings;
  status: AudioStatus;
  /** What is audible now (for the player's status and tests). */
  musicId: string | null;
  ambienceIds: string[];
  /** Sounds that couldn't be loaded (deleted or damaged files), by id. */
  failed: string[];
  previewSrc: string | null;
  /** The text block's own audio: what plays now, or what is waiting for a click. */
  line: LineState | null;
};

export type DialogueSound = { id: string; src: string; kind: "recording" | "clip"; durationMs?: number | null };
export type LineState = { key: string; id: string; state: "loading" | "playing" | "ended" | "blocked" | "failed" };

type Voice = {
  key: string;
  sound: PlayableSound;
  channel: "music" | "ambience";
  el: HTMLAudioElement;
  /** 0–1, animated for fades. */
  level: number;
  target: number;
  fadeTimer: ReturnType<typeof setInterval> | null;
  leaving: boolean;
  failed: boolean;
};

const MUSIC_FADE_IN_MS = 1500;
const MUSIC_FADE_OUT_MS = 1200;
const AMBIENCE_FADE_MS = 900;
const STOP_FADE_MS = 700;
const FADE_STEP_MS = 40;
const UI_MIN_GAP_MS = 70;
const UI_MAX_AT_ONCE = 3;
const SETTINGS_CACHE_KEY = "av_audio_settings";
const VOICE_RECENT = 12;
const LINE_PRELOAD_MAX = 3;

const isBrowser = () => typeof window !== "undefined" && typeof Audio !== "undefined";

export class AudioEngine {
  private settings: AudioSettings = DEFAULT_AUDIO_SETTINGS;
  private status: AudioStatus = "locked";
  private music: Voice | null = null;
  private ambience = new Map<string, Voice>();
  private leaving = new Set<Voice>();
  private failed = new Set<string>();
  private sceneKey: string | null = null;
  private pending: { audio: ResolvedSceneAudio; sceneKey: string | null } | null = null;
  private ctx: AudioContext | null = null;
  private uiLast = new Map<string, number>();
  private uiPlaying = 0;
  private uiPool = new Map<string, HTMLAudioElement[]>();
  /** The last interface sounds actually played, newest last (for diagnostics and tests). */
  private uiLog: string[] = [];
  // Character voices: one line speaks at a time.
  private speech: { el: HTMLAudioElement; characterId: string; clipId: string; lineKey: string; fadeTimer: ReturnType<typeof setInterval> | null } | null = null;
  private spokenLine: string | null = null;
  private recentVoices = new Map<string, string[]>();
  private voiceLog: string[] = [];
  /** How many music/ambience voices have been started (each start is a fresh play from the top). */
  // Dialogue audio attached to text blocks.
  private line: { el: HTMLAudioElement; key: string; sound: DialogueSound; fadeTimer: ReturnType<typeof setInterval> | null } | null = null;
  private lineKey: string | null = null;
  private lineSound: DialogueSound | null = null;
  private lineState: LineState | null = null;
  private lineCache = new Map<string, HTMLAudioElement>();
  private lineLog: string[] = [];
  private started = 0;
  private preview: { el: HTMLAudioElement; src: string; channel: AudioChannel; onEnd?: () => void } | null = null;
  private listeners = new Set<() => void>();
  private snap: AudioSnapshot;
  private unlockInstalled = false;

  constructor() {
    if (isBrowser()) {
      try {
        const cached = localStorage.getItem(SETTINGS_CACHE_KEY);
        if (cached) this.settings = audioSettingsSchema.parse(JSON.parse(cached));
      } catch {
        // ignore a damaged cache
      }
      const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (ua?.hasBeenActive) this.status = "ready";
    }
    this.snap = this.makeSnapshot();
  }

  // ---- store (for React's useSyncExternalStore) ---------------------------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private makeSnapshot(): AudioSnapshot {
    const audible = (v: Voice) => !v.leaving && !v.failed;
    return {
      settings: this.settings,
      status: this.status,
      musicId: this.music && audible(this.music) ? this.music.sound.id : null,
      ambienceIds: [...this.ambience.values()].filter(audible).map((v) => v.sound.id),
      failed: [...this.failed],
      previewSrc: this.preview?.src ?? null,
      line: this.lineState,
    };
  }
  private emit() {
    this.snap = this.makeSnapshot();
    for (const fn of this.listeners) fn();
  }

  // ---- settings ------------------------------------------------------------
  /** Applies new settings at once (volumes, toggles, mute). */
  setSettings(next: AudioSettings) {
    this.settings = audioSettingsSchema.parse(next);
    try {
      localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(this.settings));
    } catch {
      // private mode: settings still apply for this page
    }
    this.applyVolumes();
    this.emit();
  }
  getSettings() {
    return this.settings;
  }

  // ---- autoplay unlock -----------------------------------------------------
  /** Listens for the first interaction; safe to call many times. */
  installUnlock() {
    if (!isBrowser() || this.unlockInstalled) return;
    this.unlockInstalled = true;
    const onGesture = () => this.unlock();
    for (const ev of ["pointerdown", "keydown", "touchend"] as const) window.addEventListener(ev, onGesture, { capture: true, passive: true });
  }

  /** Called on a user gesture (also by the "Enable sound" button). Starts anything that was waiting. */
  unlock() {
    if (!isBrowser()) return;
    try {
      this.ctx ??= new AudioContext();
      if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
    } catch {
      this.ctx = null;
    }
    // A block whose audio the browser held back plays once the reader clicks anywhere,
    // unless that click moved on to another block (which then plays its own).
    const held = this.lineState?.state === "blocked" ? this.lineKey : null;
    if (held) setTimeout(() => this.lineState?.state === "blocked" && this.lineKey === held && this.replayLine(), 250);
    if (this.status === "ready" && !this.pending) return;
    this.status = "ready";
    const waiting = this.pending;
    this.pending = null;
    if (waiting) this.setScene(waiting.audio, waiting.sceneKey);
    else this.resumeAll();
    this.emit();
  }

  private resumeAll() {
    for (const v of this.voices()) if (!v.leaving) this.applyVolume(v);
  }

  private refused(err: unknown) {
    if ((err as DOMException)?.name === "NotAllowedError" && this.status !== "blocked") {
      this.status = "blocked";
      // Remember what should be playing; the next gesture (or Enable sound) starts it once.
      this.pending = { audio: this.currentAudio(), sceneKey: this.sceneKey };
      this.emit();
    }
  }

  private currentAudio(): ResolvedSceneAudio {
    const live = (v: Voice | null) => (v && !v.leaving ? v.sound : null);
    const track = live(this.music);
    return { music: track ? { mode: "track", track } : { mode: "keep", track: null }, ambience: [...this.ambience.values()].filter((v) => !v.leaving).map((v) => v.sound) };
  }

  // ---- scenes --------------------------------------------------------------
  /**
   * What the current scene should sound like. Calling it again with the same
   * audio changes nothing (no restart). `sceneKey` identifies the scene
   * (e.g. its location): one-shot sounds play only when it changes.
   */
  setScene(audio: ResolvedSceneAudio, sceneKey: string | null) {
    if (!isBrowser()) return;
    const sceneChanged = sceneKey !== this.sceneKey;
    this.sceneKey = sceneKey;
    if (this.status !== "ready") {
      this.pending = { audio: mergePending(this.pending?.audio, audio), sceneKey };
      return;
    }

    // Music
    const m = audio.music;
    if (m.mode === "silence") this.fadeOutMusic(MUSIC_FADE_OUT_MS);
    else if (m.mode === "track" && m.track) {
      const cur = this.music;
      if (cur && !cur.leaving && cur.sound.id === m.track.id && cur.sound.src === m.track.src) {
        cur.sound = m.track;
        cur.el.loop = m.track.loop;
        this.applyVolume(cur);
      } else {
        const revived = [...this.leaving].find((v) => v.channel === "music" && v.sound.id === m.track!.id && v.sound.src === m.track!.src);
        this.fadeOutMusic(MUSIC_FADE_OUT_MS);
        if (revived) {
          this.leaving.delete(revived);
          revived.leaving = false;
          revived.sound = m.track;
          revived.el.loop = m.track.loop;
          this.music = revived;
          this.fade(revived, 1, MUSIC_FADE_IN_MS);
        } else {
          this.music = this.start(m.track, "music", MUSIC_FADE_IN_MS);
        }
      }
    }

    // Environmental sounds
    const loops = audio.ambience.filter((a) => a.loop);
    const wanted = new Set(loops.map((a) => a.id));
    for (const [id, v] of this.ambience) {
      if (!wanted.has(id)) {
        this.ambience.delete(id);
        this.retire(v, AMBIENCE_FADE_MS);
      }
    }
    for (const a of loops) {
      const cur = this.ambience.get(a.id);
      if (cur && cur.sound.src === a.src) {
        cur.sound = a;
        this.applyVolume(cur);
        continue;
      }
      if (cur) this.retire(cur, AMBIENCE_FADE_MS);
      const revived = [...this.leaving].find((v) => v.channel === "ambience" && v.sound.id === a.id && v.sound.src === a.src);
      if (revived) {
        this.leaving.delete(revived);
        revived.leaving = false;
        revived.sound = a;
        this.ambience.set(a.id, revived);
        this.fade(revived, 1, AMBIENCE_FADE_MS);
      } else {
        this.ambience.set(a.id, this.start(a, "ambience", AMBIENCE_FADE_MS));
      }
    }
    if (sceneChanged) for (const a of audio.ambience.filter((x) => !x.loop)) this.oneShot(a);
    this.emit();
  }

  /** Leaving the player: everything fades out and is released. */
  stopScene(fadeMs = STOP_FADE_MS) {
    this.stopVoice(Math.min(fadeMs, 200));
    this.stopLine(Math.min(fadeMs, 200));
    this.pending = null;
    this.sceneKey = null;
    this.fadeOutMusic(fadeMs);
    for (const v of this.ambience.values()) this.retire(v, fadeMs);
    this.ambience.clear();
    this.emit();
  }

  private fadeOutMusic(ms: number) {
    if (!this.music) return;
    this.retire(this.music, ms);
    this.music = null;
  }

  private start(sound: PlayableSound, channel: "music" | "ambience", fadeMs: number): Voice {
    this.started++;
    const el = new Audio();
    el.preload = "auto";
    el.loop = sound.loop;
    el.src = sound.src;
    const v: Voice = { key: `${channel}:${sound.id}`, sound, channel, el, level: 0, target: 1, fadeTimer: null, leaving: false, failed: false };
    el.volume = 0;
    el.onerror = () => {
      v.failed = true;
      this.failed.add(sound.id);
      this.release(v);
      if (this.music === v) this.music = null;
      if (this.ambience.get(sound.id) === v) this.ambience.delete(sound.id);
      this.emit();
    };
    el.onended = () => {
      if (!el.loop && this.music === v) {
        this.music = null;
        this.release(v);
        this.emit();
      }
    };
    this.applyVolume(v);
    this.fade(v, 1, fadeMs);
    return v;
  }

  private oneShot(sound: PlayableSound) {
    const vol = channelVolume(this.settings, "ambience") * sound.volume;
    if (vol <= 0) return;
    const el = new Audio(sound.src);
    el.volume = clamp01(vol);
    const done = () => {
      el.removeAttribute("src");
      el.load();
    };
    el.onended = done;
    el.onerror = () => {
      this.failed.add(sound.id);
      done();
      this.emit();
    };
    el.play().catch((e) => this.refused(e));
  }

  private retire(v: Voice, ms: number) {
    if (v.leaving) return;
    v.leaving = true;
    this.leaving.add(v);
    this.fade(v, 0, ms, () => {
      if (v.leaving) {
        this.leaving.delete(v);
        this.release(v);
      }
    });
  }

  private release(v: Voice) {
    if (v.fadeTimer) clearInterval(v.fadeTimer);
    v.fadeTimer = null;
    v.el.onerror = null;
    v.el.onended = null;
    v.el.pause();
    v.el.removeAttribute("src");
    v.el.load();
  }

  private fade(v: Voice, to: number, ms: number, done?: () => void) {
    if (v.fadeTimer) clearInterval(v.fadeTimer);
    v.target = to;
    const from = v.level;
    const steps = Math.max(1, Math.round(ms / FADE_STEP_MS));
    let i = 0;
    const tick = () => {
      i++;
      v.level = from + (to - from) * Math.min(1, i / steps);
      this.applyVolume(v);
      if (i >= steps) {
        if (v.fadeTimer) clearInterval(v.fadeTimer);
        v.fadeTimer = null;
        done?.();
      }
    };
    if (ms <= 0) {
      i = steps - 1;
      tick();
    } else {
      v.fadeTimer = setInterval(tick, FADE_STEP_MS);
    }
  }

  private voices() {
    return [...(this.music ? [this.music] : []), ...this.ambience.values(), ...this.leaving];
  }

  private applyVolumes() {
    for (const v of this.voices()) this.applyVolume(v);
    if (this.speech) {
      const vol = channelVolume(this.settings, "voice");
      if (vol <= 0) this.stopVoice(0);
      else if (!this.speech.fadeTimer) this.speech.el.volume = clamp01(vol);
    }
    if (this.line) {
      const vol = channelVolume(this.settings, "dialogue");
      if (vol <= 0) this.stopLine(0);
      else if (!this.line.fadeTimer) this.line.el.volume = clamp01(vol);
    }
    if (this.preview) {
      this.preview.el.volume = clamp01(channelVolume(this.settings, this.preview.channel));
    }
  }

  /** Sets the element's volume; pauses it while its channel is silent, resumes when it isn't. */
  private applyVolume(v: Voice) {
    if (v.failed) return;
    const channel = channelVolume(this.settings, v.channel);
    v.el.volume = clamp01(channel * v.sound.volume * v.level);
    const silent = channel <= 0 || (v.leaving && v.level <= 0.001);
    if (silent) {
      if (!v.el.paused) v.el.pause();
    } else if (v.el.paused && this.status === "ready" && !(v.el.ended && !v.el.loop)) {
      v.el.play().catch((e) => this.refused(e));
    }
  }

  // ---- character voices -----------------------------------------------------
  /**
   * Called for every dialogue line shown. Each line speaks at most once:
   * re-renders and repeated calls with the same `lineKey` do nothing. A new
   * line stops the previous voice (a quick fade). `decide` runs only when a
   * voice could actually be heard, and returns the clip (or null for none).
   * `silent` (e.g. after Skip) moves on without speaking.
   */
  speak(lineKey: string, decide: () => { clip: { id: string; characterId: string; src: string } } | null, opts: { silent?: boolean } = {}) {
    if (!isBrowser() || lineKey === this.spokenLine) return;
    this.spokenLine = lineKey;
    this.stopVoice(90);
    if (opts.silent || this.status !== "ready" || channelVolume(this.settings, "voice") <= 0) return;
    const d = decide();
    if (d) this.startVoice(d.clip, lineKey);
  }

  /** Plays one clip now on the voice channel (the editor's "Test voice" and the line's play button). */
  sayNow(clip: { id: string; characterId: string; src: string }) {
    if (!isBrowser()) return;
    this.stopVoice(60);
    this.startVoice(clip, `test:${clip.id}:${performance.now()}`);
  }

  /** The clips a character spoke most recently, oldest first (for avoiding repeats). */
  recentVoiceClips(characterId: string): string[] {
    return this.recentVoices.get(characterId) ?? [];
  }

  /** Milliseconds left of the voice that's speaking (0 if none), so Auto can wait for it. */
  voiceRemainingMs(): number {
    const el = this.speech?.el;
    if (!el || el.paused || !Number.isFinite(el.duration)) return 0;
    return Math.max(0, (el.duration - el.currentTime) * 1000);
  }

  /** Fades out and frees the voice that's speaking. */
  stopVoice(fadeMs = 120) {
    const sp = this.speech;
    if (!sp) return;
    this.speech = null;
    if (sp.fadeTimer) clearInterval(sp.fadeTimer);
    const release = () => {
      if (sp.fadeTimer) clearInterval(sp.fadeTimer);
      sp.el.onended = null;
      sp.el.onerror = null;
      sp.el.pause();
      sp.el.removeAttribute("src");
      sp.el.load();
    };
    if (fadeMs <= 0 || sp.el.paused) return release();
    const from = sp.el.volume;
    const steps = Math.max(1, Math.round(fadeMs / FADE_STEP_MS));
    let i = 0;
    sp.fadeTimer = setInterval(() => {
      i++;
      sp.el.volume = clamp01(from * (1 - i / steps));
      if (i >= steps) release();
    }, FADE_STEP_MS);
  }

  /** Forgets which line spoke last (leaving a story), so coming back speaks again. */
  resetSpeech() {
    this.stopVoice(0);
    this.spokenLine = null;
  }

  private startVoice(clip: { id: string; characterId: string; src: string }, lineKey: string) {
    const vol = channelVolume(this.settings, "voice");
    if (vol <= 0) return;
    const el = new Audio(clip.src);
    el.preload = "auto";
    el.volume = clamp01(vol);
    const sp = { el, characterId: clip.characterId, clipId: clip.id, lineKey, fadeTimer: null };
    this.speech = sp;
    const recent = [...(this.recentVoices.get(clip.characterId) ?? []), clip.id].slice(-VOICE_RECENT);
    this.recentVoices.set(clip.characterId, recent);
    this.voiceLog = [...this.voiceLog.slice(-39), `${clip.characterId}:${clip.id}`];
    const done = () => {
      if (this.speech === sp) this.stopVoice(0);
    };
    el.onended = done;
    el.onerror = () => {
      // A deleted or broken clip: the line simply shows without a voice.
      this.failed.add(clip.id);
      done();
    };
    el.play().catch((e) => {
      if ((e as DOMException)?.name === "NotAllowedError") this.refused(e);
      done();
    });
  }

  // ---- dialogue audio (attached to text blocks) ----------------------------
  /**
   * Called for every text block shown, with its attached audio (or null).
   * Each `key` (one visit of one block) plays at most once: re-renders and
   * repeated calls do nothing, so a block only plays again when the reader
   * comes back to it on purpose (a new key). A new block stops the previous
   * recording; a short clip may finish while a block without audio follows.
   * The automatic character voice is silenced while block audio plays.
   * If the browser refuses autoplay, the state becomes "blocked" and the
   * player offers a play button; nothing retries on its own.
   */
  playLine(key: string, sound: DialogueSound | null, opts: { silent?: boolean } = {}) {
    if (!isBrowser() || key === this.lineKey) return;
    this.lineKey = key;
    this.lineSound = sound;
    if (!sound) {
      // A clip may ring out over a quiet block; a recording belongs to its own block.
      if (this.line && this.line.sound.kind === "recording") this.stopLine(90);
      this.setLineState(null);
      return;
    }
    this.stopLine(90);
    this.stopVoice(90);
    if (opts.silent || channelVolume(this.settings, "dialogue") <= 0) return this.setLineState(null);
    // Before the first click on this page, try anyway: browsers often allow sound after a
    // click on the previous page. If refused, the player shows a play button.
    this.startLine(sound, key);
  }

  /** Plays the current block's audio again from the start (the player's play button; it is a click, so sound is allowed). */
  replayLine() {
    if (!isBrowser() || !this.lineSound || !this.lineKey) return;
    this.unlock();
    this.stopLine(60);
    this.stopVoice(60);
    if (channelVolume(this.settings, "dialogue") <= 0) return;
    this.startLine(this.lineSound, this.lineKey);
  }

  /** Milliseconds left of the block's audio (its known length while it loads), so Auto can wait for it. */
  lineRemainingMs(): number {
    const l = this.line;
    if (!l) return 0;
    const el = l.el;
    if (Number.isFinite(el.duration) && el.duration > 0) return el.paused && el.currentTime > 0 ? 0 : Math.max(0, (el.duration - el.currentTime) * 1000);
    return l.sound.durationMs ?? 0;
  }

  /** Starts fetching the next blocks' audio, so it plays without a gap. Keeps only a few. */
  preloadLines(srcs: string[]) {
    if (!isBrowser()) return;
    const want = new Set(srcs.slice(0, LINE_PRELOAD_MAX));
    for (const [src, el] of this.lineCache) {
      if (want.has(src)) continue;
      el.removeAttribute("src");
      el.load();
      this.lineCache.delete(src);
    }
    for (const src of want) {
      if (this.lineCache.has(src) || this.line?.sound.src === src) continue;
      const el = new Audio();
      el.preload = "auto";
      el.src = src;
      this.lineCache.set(src, el);
    }
  }

  /** Fades out and frees the block's audio. */
  stopLine(fadeMs = 120) {
    const l = this.line;
    if (!l) return;
    this.line = null;
    if (l.fadeTimer) clearInterval(l.fadeTimer);
    const release = () => {
      if (l.fadeTimer) clearInterval(l.fadeTimer);
      l.el.onended = null;
      l.el.onerror = null;
      l.el.onplaying = null;
      l.el.pause();
      l.el.removeAttribute("src");
      l.el.load();
    };
    if (this.lineState?.key === l.key && (this.lineState.state === "playing" || this.lineState.state === "loading")) this.setLineState({ ...this.lineState, state: "ended" });
    if (fadeMs <= 0 || l.el.paused) return release();
    const from = l.el.volume;
    const steps = Math.max(1, Math.round(fadeMs / FADE_STEP_MS));
    let i = 0;
    l.fadeTimer = setInterval(() => {
      i++;
      l.el.volume = clamp01(from * (1 - i / steps));
      if (i >= steps) release();
    }, FADE_STEP_MS);
  }

  /** Leaving the player: stops the block's audio and forgets which block played, so coming back plays again. */
  resetLine() {
    this.stopLine(0);
    this.preloadLines([]);
    this.lineKey = null;
    this.lineSound = null;
    this.setLineState(null);
  }

  private setLineState(next: LineState | null) {
    const cur = this.lineState;
    if (cur === next || (cur && next && cur.key === next.key && cur.id === next.id && cur.state === next.state)) return;
    this.lineState = next;
    this.emit();
  }

  private startLine(sound: DialogueSound, key: string) {
    const vol = channelVolume(this.settings, "dialogue");
    if (vol <= 0) return;
    const cached = this.lineCache.get(sound.src);
    this.lineCache.delete(sound.src);
    const el = cached ?? new Audio(sound.src);
    el.preload = "auto";
    el.volume = clamp01(vol);
    if (cached) el.currentTime = 0;
    const l = { el, key, sound, fadeTimer: null };
    this.line = l;
    this.setLineState({ key, id: sound.id, state: "loading" });
    const mine = () => this.line === l;
    let logged = false;
    el.onplaying = () => {
      if (!mine()) return;
      // What was actually heard (a refused attempt isn't).
      if (!logged) this.lineLog = [...this.lineLog.slice(-39), `${sound.kind}:${sound.id}`];
      logged = true;
      this.setLineState({ key, id: sound.id, state: "playing" });
    };
    el.onended = () => {
      if (!mine()) return;
      this.stopLine(0);
      this.setLineState({ key, id: sound.id, state: "ended" });
    };
    el.onerror = () => {
      // A deleted or damaged file: the block simply shows without sound.
      if (!mine()) return;
      this.failed.add(sound.id);
      this.stopLine(0);
      this.setLineState({ key, id: sound.id, state: "failed" });
    };
    el.play().catch((e) => {
      if (!mine()) return;
      const blocked = (e as DOMException)?.name === "NotAllowedError";
      if (blocked) this.refused(e);
      this.stopLine(0);
      this.setLineState({ key, id: sound.id, state: blocked ? "blocked" : "failed" });
    });
  }

  // ---- interface sounds -----------------------------------------------------
  playUi(event: UiSoundEvent) {
    if (!isBrowser()) return;
    const vol = channelVolume(this.settings, "sfx");
    if (vol <= 0) return;
    const choice = uiSoundFor(this.settings, event);
    if (choice.kind === "off") return;
    const now = performance.now();
    if (now - (this.uiLast.get(event) ?? -Infinity) < UI_MIN_GAP_MS) return;
    if (this.uiPlaying >= UI_MAX_AT_ONCE) return;
    this.uiLast.set(event, now);
    this.uiLog = [...this.uiLog.slice(-19), `${event}:${choice.kind === "asset" ? "file" : choice.set}`];
    if (choice.kind === "asset") return this.playUiFile(choice.src, vol, event);
    this.playBuiltin(event, choice.set, vol);
  }

  private playBuiltin(event: UiSoundEvent, set: "soft" | "crystal", vol: number) {
    try {
      this.ctx ??= new AudioContext();
    } catch {
      return;
    }
    if (this.ctx.state !== "running") {
      void this.ctx.resume().catch(() => undefined);
      if ((this.ctx.state as AudioContextState) !== "running") return;
    }
    this.uiPlaying++;
    playBuiltinSound(this.ctx, event, set, vol);
    setTimeout(() => this.uiPlaying--, 250);
  }

  private playUiFile(src: string, vol: number, event: UiSoundEvent) {
    const pool = this.uiPool.get(src) ?? [];
    this.uiPool.set(src, pool);
    let el = pool.find((e) => e.paused || e.ended);
    if (!el) {
      if (pool.length >= UI_MAX_AT_ONCE) return;
      el = new Audio(src);
      el.preload = "auto";
      pool.push(el);
    }
    const audio = el;
    audio.volume = clamp01(vol);
    audio.currentTime = 0;
    this.uiPlaying++;
    const done = () => {
      this.uiPlaying = Math.max(0, this.uiPlaying - 1);
    };
    audio.onended = done;
    audio.onerror = () => {
      done();
      // A deleted file: drop it and use the built-in sound instead.
      this.uiPool.delete(src);
      this.playBuiltin(event, "soft", vol);
    };
    audio.play().catch(() => done());
  }

  /**
   * A read-only view of what is playing right now: each voice's file, loop
   * flag, element volume and paused state. Used by the browser tests (it is
   * exposed as window.__animeverseAudio) and handy when debugging.
   */
  inspect() {
    const voice = (v: Voice) => ({
      id: v.sound.id,
      src: v.sound.src,
      channel: v.channel,
      loop: v.el.loop,
      volume: Math.round(v.el.volume * 1000) / 1000,
      paused: v.el.paused,
      leaving: v.leaving,
      failed: v.failed,
    });
    return {
      status: this.status,
      sceneKey: this.sceneKey,
      started: this.started,
      music: this.music ? voice(this.music) : null,
      ambience: [...this.ambience.values()].map(voice),
      leaving: [...this.leaving].map(voice),
      ui: [...this.uiLog],
      voice: this.speech
        ? { clipId: this.speech.clipId, characterId: this.speech.characterId, lineKey: this.speech.lineKey, volume: Math.round(this.speech.el.volume * 1000) / 1000, paused: this.speech.el.paused }
        : null,
      voiceLog: [...this.voiceLog],
      line: this.line
        ? { id: this.line.sound.id, kind: this.line.sound.kind, key: this.line.key, volume: Math.round(this.line.el.volume * 1000) / 1000, paused: this.line.el.paused }
        : null,
      lineState: this.lineState,
      lineLog: [...this.lineLog],
      linePreloads: [...this.lineCache.keys()],
      preview: this.preview ? { src: this.preview.src, volume: this.preview.el.volume, paused: this.preview.el.paused } : null,
    };
  }

  // ---- previews -------------------------------------------------------------
  /** Plays one sound for previewing (stops any other preview). Uses the channel's volume, so sliders apply live. */
  playPreview(src: string, channel: AudioChannel, onEnd?: () => void) {
    if (!isBrowser()) return;
    this.stopPreview();
    const el = new Audio(src);
    el.volume = clamp01(channelVolume(this.settings, channel));
    this.preview = { el, src, channel, onEnd };
    const end = () => {
      if (this.preview?.el === el) this.stopPreview();
    };
    el.onended = end;
    el.onerror = end;
    this.unlock();
    el.play().catch(end);
    this.emit();
  }

  stopPreview() {
    const p = this.preview;
    if (!p) return;
    this.preview = null;
    p.el.onended = null;
    p.el.onerror = null;
    p.el.pause();
    p.el.removeAttribute("src");
    p.el.load();
    p.onEnd?.();
    this.emit();
  }
}

function mergePending(prev: ResolvedSceneAudio | undefined, next: ResolvedSceneAudio): ResolvedSceneAudio {
  // "keep" while waiting means: whatever was going to play still should.
  if (next.music.mode === "keep" && prev) return { music: prev.music, ambience: next.ambience };
  return next;
}

let engine: AudioEngine | null = null;

/** The tab's audio engine (created on first use in the browser). */
export function getAudioEngine(): AudioEngine {
  if (!engine) {
    engine = new AudioEngine();
    if (isBrowser()) (window as Window & { __animeverseAudio?: AudioEngine }).__animeverseAudio = engine;
  }
  return engine;
}
