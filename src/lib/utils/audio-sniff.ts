/** Detects an audio type from its magic bytes; never trust the client MIME type or extension. */
export type SniffedAudio = { mime: "audio/mpeg" | "audio/wav" | "audio/ogg" | "audio/mp4"; ext: "mp3" | "wav" | "ogg" | "m4a" };

const ascii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

export function sniffAudio(b: Uint8Array): SniffedAudio | null {
  if (b.length < 12) return null;
  // MP3 with an ID3 tag, or a bare MPEG audio frame (sync word 0xFFE, layer III/II).
  if (ascii(b, 0, "ID3")) return { mime: "audio/mpeg", ext: "mp3" };
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return { mime: "audio/mpeg", ext: "mp3" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return { mime: "audio/wav", ext: "wav" };
  if (ascii(b, 0, "OggS")) return { mime: "audio/ogg", ext: "ogg" };
  // MPEG-4 audio (M4A / AAC in MP4): "ftyp" box with an audio brand.
  if (ascii(b, 4, "ftyp")) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (["M4A ", "M4B ", "mp42", "isom", "mp41", "dash", "iso2", "iso5", "iso6"].includes(brand)) return { mime: "audio/mp4", ext: "m4a" };
  }
  return null;
}
