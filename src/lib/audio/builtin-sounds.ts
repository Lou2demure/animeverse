import type { BuiltinSoundSet, UiSoundEvent } from "./schemas";

/**
 * Built-in interface sounds, synthesised with the Web Audio API: no files to
 * download or store, and no licensing questions. Each event is a tiny
 * melody (frequencies in Hz) played as short soft blips.
 */
const NOTES: Record<UiSoundEvent, number[]> = {
  click: [880],
  navigate: [660],
  choice: [784, 1175],
  open: [523, 784],
  close: [784, 523],
  save: [659, 988, 1319],
  load: [988, 659],
  confirm: [784, 1047],
};

const SETS: Record<BuiltinSoundSet, { wave: OscillatorType; pitch: number; length: number; gap: number; peak: number }> = {
  soft: { wave: "sine", pitch: 1, length: 0.09, gap: 0.07, peak: 0.22 },
  crystal: { wave: "triangle", pitch: 1.5, length: 0.12, gap: 0.06, peak: 0.16 },
};

export function playBuiltinSound(ctx: AudioContext, event: UiSoundEvent, set: BuiltinSoundSet, volume: number) {
  const s = SETS[set];
  const t0 = ctx.currentTime + 0.005;
  NOTES[event].forEach((freq, i) => {
    const start = t0 + i * s.gap;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = s.wave;
    osc.frequency.setValueAtTime(freq * s.pitch, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, s.peak * volume), start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + s.length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + s.length + 0.02);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
  });
}
