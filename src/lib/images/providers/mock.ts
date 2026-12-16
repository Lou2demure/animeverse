import type { GeneratedImage, ImageProvider, ImageRequest } from "../types";

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/**
 * DEMO MODE image provider. Produces a deterministic stylised SVG (gradient
 * sky, silhouette, label) so layouts and asset pipelines can be tested
 * without an image API. Output is visibly marked "demo art".
 */
export class MockImageProvider implements ImageProvider {
  readonly id = "mock";
  readonly isMock = true;
  readonly capabilities = { referenceImages: false, maxReferences: 0, transparentBackground: true };

  async generate(req: ImageRequest): Promise<GeneratedImage> {
    const seed = req.seed ?? hash(`${req.kind}:${req.prompt}`);
    const hueA = seed % 360;
    const hueB = (hueA + 40 + (seed % 80)) % 360;
    const { width: w, height: h } = req;
    const label = esc(req.prompt.slice(0, 60));
    const figure =
      req.kind === "sprite" || req.kind === "portrait"
        ? `<g fill="hsl(${hueA} 30% 12%)" opacity="0.85">
             <circle cx="${w / 2}" cy="${h * 0.32}" r="${Math.min(w, h) * 0.13}"/>
             <path d="M ${w * 0.28} ${h} Q ${w / 2} ${h * 0.38} ${w * 0.72} ${h} Z"/>
           </g>`
        : `<path d="M0 ${h * 0.72} Q ${w * 0.25} ${h * 0.6} ${w * 0.5} ${h * 0.7} T ${w} ${h * 0.66} V ${h} H 0 Z" fill="hsl(${hueB} 35% 14%)"/>`;
    const bg =
      req.kind === "sprite"
        ? ""
        : `<rect width="100%" height="100%" fill="url(#g)"/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="hsl(${hueA} 60% 22%)"/><stop offset="1" stop-color="hsl(${hueB} 70% 62%)"/>
  </linearGradient></defs>
  ${bg}
  ${figure}
  <text x="16" y="${h - 16}" font-family="sans-serif" font-size="14" fill="white" opacity="0.7">demo art · ${label}</text>
</svg>`;
    return { bytes: new TextEncoder().encode(svg), mimeType: "image/svg+xml", provider: this.id, model: null, seed };
  }
}
