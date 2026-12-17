"use client";

import { useRef, useState } from "react";
import { Button } from "./button";

/**
 * A button that asks for confirmation in a styled modal (<dialog>) before
 * running a destructive action.
 */
export function ConfirmButton({
  children,
  title,
  body,
  confirmLabel = "Delete",
  onConfirm,
  variant = "danger",
  size = "sm",
  icon,
  className,
  disabled,
  confirmVariant = "danger",
  ariaLabel,
}: {
  children: React.ReactNode;
  title: string;
  body: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
  variant?: "danger" | "ghost" | "secondary";
  size?: "sm" | "md";
  icon?: React.ReactNode;
  className?: string;
  disabled?: boolean;
  confirmVariant?: "danger" | "primary";
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button variant={variant} size={size} icon={icon} className={className} disabled={disabled || busy} onClick={() => ref.current?.showModal()} aria-label={ariaLabel} data-sfx="open">
        {children}
      </Button>
      <dialog
        ref={ref}
        className="vn-panel m-auto w-[min(92vw,420px)] rounded-2xl p-0 text-ink backdrop:bg-black/60 backdrop:backdrop-blur-sm"
        onClick={(e) => e.target === ref.current && ref.current?.close()}
      >
        <div className="p-6">
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          <p className="mt-2 text-sm text-ink-muted">{body}</p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => ref.current?.close()} data-sfx="close">
              Cancel
            </Button>
            <Button
              variant={confirmVariant}
              size="sm"
              disabled={busy}
              data-sfx="confirm"
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                } finally {
                  setBusy(false);
                  ref.current?.close();
                }
              }}
            >
              {busy ? "Working…" : confirmLabel}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
