import { AssetImage } from "@/components/ui/asset-image";
import { cn } from "@/lib/utils/cn";
import { assetUrl } from "@/lib/visuals/urls";

const SKIES = [
  "linear-gradient(180deg, #1a1440 0%, #3b2468 38%, #a24a7d 72%, #f29b8a 100%)",
  "linear-gradient(180deg, #0a0a24 0%, #1c1850 45%, #3a3a8c 78%, #7f7fd0 100%)",
  "linear-gradient(180deg, #24305e 0%, #6b6aa8 35%, #f1a7a1 75%, #ffd9a8 100%)",
  "linear-gradient(180deg, #2a1d4f 0%, #6b3d7a 40%, #e08bb0 78%, #ffd0e0 100%)",
];
const STARS = [[8, 18], [17, 42], [26, 12], [35, 30], [47, 16], [56, 38], [64, 10], [90, 46], [94, 14]];
const PETALS = [[14, 58, 20], [30, 74, -30], [44, 52, 50], [61, 66, 10], [72, 82, -15], [86, 60, 35]];

/** Shown for stories without a thumbnail. The sky follows from the story's id, so it stays the same everywhere. */
function CoverPlaceholder({ id }: { id: string }) {
  const n = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return (
    <div className="absolute inset-0" style={{ background: SKIES[n % SKIES.length] }} data-testid="cover-placeholder">
      <svg className="h-full w-full" viewBox="0 0 160 90" preserveAspectRatio="xMidYMax slice">
        {STARS.map(([x, y]) => (
          <circle key={x} cx={x * 1.6} cy={y * 0.9} r="0.5" fill="#fff" opacity="0.7" />
        ))}
        <circle cx="122" cy="26" r="17" fill="#ffe7c2" opacity="0.14" />
        <circle cx="122" cy="26" r="11" fill="#ffe7c2" />
        <path fill="#1a1236" opacity="0.45" d="M0 66 L22 55 L40 63 L64 50 L88 62 L112 53 L134 63 L160 54 V90 H0Z" />
        <g fill="#120c28">
          <path d="M0 77 Q40 69 80 77 T160 74 V90 H0Z" />
          <path d="M24 78 V56 H27 V50 L33 43 L39 50 V56 H58 V78Z" />
          <path d="M100 53 H130 L129 56 H126 V77 H123.5 V61 H106.5 V77 H104 V56 H101Z" />
        </g>
        <circle cx="33" cy="52" r="1.7" fill="#f3c677" opacity="0.9" />
        {[43, 48, 53].map((x) => (
          <rect key={x} x={x} y="61" width="2.2" height="3.5" fill="#f3c677" opacity="0.65" />
        ))}
        {PETALS.map(([x, y, turn]) => (
          <ellipse key={x} cx={x * 1.6} cy={y * 0.9} rx="1.7" ry="0.9" fill="#ffc4dc" opacity="0.85" transform={`rotate(${turn} ${x * 1.6} ${y * 0.9})`} />
        ))}
      </svg>
    </div>
  );
}

/**
 * A story's picture: its own thumbnail, or the placeholder when it has none
 * or the file can't be loaded. Fills a 16:9 frame by cropping, never
 * stretching; tall art keeps its upper part, where the faces are.
 */
export function StoryCover({ id, thumbnailPath, className }: { id: string; thumbnailPath: string | null; className?: string }) {
  return (
    <div className={cn("relative aspect-video overflow-hidden", className)} data-testid="story-cover" data-custom={thumbnailPath ? "true" : "false"} aria-hidden>
      <AssetImage src={assetUrl("scene-assets", thumbnailPath)} alt="" className="absolute inset-0 h-full w-full object-[50%_20%]" fallback={<CoverPlaceholder id={id} />} />
    </div>
  );
}
