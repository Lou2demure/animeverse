"use client";

import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * An <img> that never shows a broken-image icon: if the file can't load it
 * renders the fallback (or a quiet placeholder) instead.
 */
export function AssetImage({
  src,
  alt,
  className,
  fallback,
  fit = "cover",
  loading = "lazy",
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
  fallback?: React.ReactNode;
  /** "fill" stretches: only for artwork whose shape was changed on purpose. */
  fit?: "cover" | "contain" | "fill";
  loading?: "lazy" | "eager";
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const img = useRef<HTMLImageElement>(null);
  // On a server-rendered page the file can fail before React listens for
  // onError. Ask for it once more, so that a failure is heard.
  useEffect(() => {
    const el = img.current;
    if (el?.complete && !el.naturalWidth) el.src = el.getAttribute("src")!;
  }, []);
  if (!src || failed === src) {
    return (
      fallback ?? (
        <div className={cn("flex items-center justify-center bg-line/40 text-ink-faint", className)} role="img" aria-label={alt}>
          <ImageOff className="h-5 w-5" />
        </div>
      )
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={img}
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      draggable={false}
      onError={() => setFailed(src)}
      className={cn(fit === "cover" ? "object-cover" : fit === "fill" ? "object-fill" : "object-contain", className)}
    />
  );
}
