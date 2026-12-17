"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { playUiSound } from "@/components/audio/audio-root";

/** Styled native <dialog>. Open state is controlled by the parent. */
export function Modal({
  open,
  onClose,
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      playUiSound("open");
    }
    if (!open && d.open) {
      d.close();
      playUiSound("close");
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn(
        "vn-panel m-auto max-h-[92vh] w-[min(96vw,960px)] overflow-y-auto rounded-2xl p-0 text-ink backdrop:bg-black/70 backdrop:backdrop-blur-sm",
        className,
      )}
    >
      {open && (
        <div className="relative">
          <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface-strong px-5 py-3">
            <h2 className="font-display text-lg font-semibold">{title}</h2>
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-ink-muted hover:bg-line hover:text-ink" aria-label="Close" data-sfx="none">
              <X className="h-5 w-5" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
