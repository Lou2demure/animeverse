/**
 * Short generated test sounds for the audio settings ("Test" buttons), made
 * in the browser as WAV files: nothing to download or store.
 */
function wav(samples: Float32Array, rate: number): Blob {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (at: number, s: string) => [...s].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  str(0, "RIFF");
  data.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  str(36, "data");
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([data.buffer], { type: "audio/wav" });
}

const cache = new Map<string, string>();

/** A gentle arpeggio (music), soft filtered noise like rain (ambience) or a short rising "hm?" (voice). */
export function testToneUrl(kind: "music" | "ambience" | "voice"): string {
  const hit = cache.get(kind);
  if (hit) return hit;
  const rate = 22050;
  const len = kind === "voice" ? Math.round(rate * 0.6) : rate * 3;
  const out = new Float32Array(len);
  if (kind === "music") {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25];
    const per = len / notes.length;
    for (let i = 0; i < len; i++) {
      const n = Math.floor(i / per);
      const t = (i % per) / rate;
      const env = Math.exp(-t * 3) * Math.min(1, t * 200);
      out[i] = 0.35 * env * Math.sin(2 * Math.PI * notes[n] * (i / rate));
    }
  } else if (kind === "voice") {
    // A voice-like vowel: a gliding pitch with a few harmonics.
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const f = 220 + 90 * (t / 0.6);
      phase += (2 * Math.PI * f) / rate;
      const env = Math.min(1, t * 30) * Math.min(1, (len - i) / (rate * 0.12));
      out[i] = 0.3 * env * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase));
    }
  } else {
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = last * 0.92 + (Math.random() * 2 - 1) * 0.08;
      const edge = Math.min(1, i / (rate * 0.3), (len - i) / (rate * 0.3));
      out[i] = last * 1.6 * edge;
    }
  }
  const url = URL.createObjectURL(wav(out, rate));
  cache.set(kind, url);
  return url;
}
