import { cn } from "@/lib/utils/cn";

/**
 * Procedural cinematic backdrop (sky gradient, stars, moon, skyline
 * silhouette, drifting petals). Used where no generated background exists
 * yet, and as the fallback when image generation fails.
 */
export type BackdropPreset = "twilight" | "night" | "dawn" | "sakura";

const SKIES: Record<BackdropPreset, string> = {
  twilight: "linear-gradient(180deg, #1a1440 0%, #3b2468 38%, #a24a7d 72%, #f29b8a 100%)",
  night: "linear-gradient(180deg, #05050f 0%, #0d0c2b 45%, #1c1850 80%, #2e2466 100%)",
  dawn: "linear-gradient(180deg, #24305e 0%, #6b6aa8 35%, #f1a7a1 75%, #ffd9a8 100%)",
  sakura: "linear-gradient(180deg, #2a1d4f 0%, #6b3d7a 40%, #e08bb0 78%, #ffd0e0 100%)",
};

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export function SceneBackdrop({
  preset = "twilight",
  petals = 14,
  className,
  seed = 7,
}: {
  preset?: BackdropPreset;
  petals?: number;
  className?: string;
  seed?: number;
}) {
  const r = rng(seed);
  const stars = Array.from({ length: 70 }, () => ({
    x: r() * 100,
    y: r() * 55,
    s: r() * 1.8 + 0.6,
    d: r() * 4 + 2,
  }));
  const petalList = Array.from({ length: petals }, () => ({
    x: r() * 100,
    delay: r() * -16,
    dur: r() * 8 + 10,
    drift: (r() - 0.3) * 220,
    size: r() * 6 + 7,
  }));

  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      <div className="absolute inset-0" style={{ background: SKIES[preset] }} />

      {/* stars */}
      <div className="absolute inset-0">
        {stars.map((s, i) => (
          <span
            key={i}
            className="absolute rounded-full bg-white"
            style={{
              left: `${s.x}%`,
              top: `${s.y}%`,
              width: s.s,
              height: s.s,
              animation: `twinkle ${s.d}s ease-in-out ${-s.d * 0.5}s infinite`,
            }}
          />
        ))}
      </div>

      {/* moon */}
      <div
        className="absolute right-[12%] top-[10%] h-24 w-24 rounded-full sm:h-32 sm:w-32"
        style={{
          background: "radial-gradient(circle at 35% 35%, #fffaf0, #ffe7c2 55%, #f5c98f)",
          boxShadow: "0 0 80px 20px rgb(255 220 170 / 0.35), 0 0 200px 60px rgb(255 150 190 / 0.15)",
        }}
      />

      {/* distant haze */}
      <div className="absolute inset-x-0 bottom-[18%] h-40 bg-gradient-to-t from-white/10 to-transparent blur-2xl" />

      {/* skyline: academy tower, rooftops, torii-like gate */}
      <svg className="absolute inset-x-0 bottom-0 h-[38%] w-full" viewBox="0 0 1440 400" preserveAspectRatio="xMidYMax slice">
        <path
          fill="#1a1236"
          opacity="0.55"
          d="M0 260 L80 240 L160 255 L260 220 L340 245 L420 210 L520 240 L600 225 L700 250 L820 215 L920 240 L1040 220 L1140 245 L1260 215 L1360 240 L1440 225 V400 H0Z"
        />
        <g fill="#120c28">
          <rect x="180" y="230" width="120" height="170" />
          <rect x="215" y="150" width="50" height="90" />
          <polygon points="205,150 240,110 275,150" />
          <circle cx="240" cy="185" r="14" fill="#f3c677" opacity="0.8" />
          <rect x="300" y="270" width="260" height="130" />
          {Array.from({ length: 8 }, (_, i) => (
            <rect key={i} x={318 + i * 30} y={292} width="14" height="20" fill="#f3c677" opacity={i % 3 === 0 ? 0.75 : 0.25} />
          ))}
          <rect x="980" y="290" width="16" height="110" />
          <rect x="1090" y="290" width="16" height="110" />
          <rect x="960" y="276" width="166" height="14" rx="4" />
          <rect x="970" y="300" width="146" height="8" />
          <path d="M0 330 Q 360 300 720 335 T 1440 320 V400 H0Z" />
        </g>
      </svg>

      {/* petals */}
      {petalList.map((p, i) => (
        <span
          key={i}
          className="absolute top-0 block rounded-[60%_0_60%_0] bg-gradient-to-br from-[#ffd6e7] to-[#ff8fbf] opacity-0 shadow-[0_0_6px_rgb(255_180_210/0.6)]"
          style={
            {
              left: `${p.x}%`,
              width: p.size,
              height: p.size * 0.75,
              "--drift": `${p.drift}px`,
              animation: `petal-fall ${p.dur}s linear ${p.delay}s infinite`,
            } as React.CSSProperties
          }
        />
      ))}

      {/* vignette */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgb(5_4_15/0.55)_100%)]" />
    </div>
  );
}
