"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, ClipboardPaste, Loader2, Upload, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pickFiles } from "@/lib/assets/client-upload";
import {
  checkImportable,
  filesFromTransfer,
  hasOnlyLinkOrHtml,
  hasPlainText,
  isEditableTarget,
  namePastedFile,
  UNSUPPORTED_IMAGE_MESSAGE,
} from "@/lib/assets/image-import";
import { cn } from "@/lib/utils/cn";

export type UploadResult = { ok: true } | { ok: false; error: string };
export type UploadItem = { name: string; status: "uploading" | "done" | "error"; error?: string };

type Staged = { key: string; file: File; url: string; problem: string | null; size: { w: number; h: number } | null };

/**
 * Only one importer on screen takes Ctrl+V: the one mounted last. (The assets
 * page and the character editor only show one at a time; this just makes sure
 * a paste can never land in two places.)
 */
const pasteOwners: string[] = [];

/**
 * The shared image importer: drag and drop, "choose files" and Ctrl+V paste,
 * with a preview to confirm or cancel, then per-file progress. Where the
 * images go is decided by the caller's `uploadOne` (a character's art or the
 * background/illustration library), so the importer itself never chooses a
 * destination.
 */
export function ImageImporter({
  dropLabel,
  buttonLabel,
  hint,
  destination,
  uploadOne,
  onFinished,
  limit,
  limitMessage,
  multiple = true,
  testId = "image-importer",
}: {
  dropLabel: string;
  buttonLabel: string;
  hint: string;
  /** Shown on the preview so it's clear where the images will go, e.g. "Hikari's art". */
  destination: string;
  uploadOne: (file: File, index: number) => Promise<UploadResult>;
  onFinished: () => void;
  /** Most files that can still be added (e.g. a character's remaining image slots). */
  limit?: number;
  limitMessage?: string;
  multiple?: boolean;
  testId?: string;
}) {
  const id = useId();
  const [dragging, setDragging] = useState(false);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busy, setBusy] = useState(false);
  const stagedRef = useRef(staged);
  useEffect(() => {
    stagedRef.current = staged;
  }, [staged]);

  // Free preview memory when the importer goes away.
  useEffect(() => () => stagedRef.current.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const stage = useCallback(
    (files: File[], source: "drop" | "pick" | "paste") => {
      if (busy) return;
      setNotice(null);
      if (!files.length) return;
      const list = multiple ? files : files.slice(0, 1);
      const next: Staged[] = list.map((raw, i) => {
        const file = source === "paste" ? namePastedFile(raw, i) : raw;
        const check = checkImportable(file);
        return {
          key: `${Date.now()}-${i}-${file.name}`,
          file,
          url: URL.createObjectURL(file),
          problem: check.ok ? null : check.reason,
          size: null,
        };
      });
      setStaged((prev) => {
        const merged = multiple ? [...prev, ...next] : next;
        if (!multiple) prev.forEach((s) => URL.revokeObjectURL(s.url));
        return merged;
      });
    },
    [busy, multiple],
  );

  // Ctrl+V / Cmd+V anywhere on the page (not while typing in a text field).
  useEffect(() => {
    pasteOwners.push(id);
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || pasteOwners[pasteOwners.length - 1] !== id) return;
      const data = e.clipboardData;
      const files = filesFromTransfer(data);
      const typing = isEditableTarget(e.target) || isEditableTarget(document.activeElement);
      if (typing && (files.length === 0 || hasPlainText(data))) return; // a normal text paste
      if (files.length === 0) {
        if (typing) return;
        setNotice(
          hasOnlyLinkOrHtml(data)
            ? "That paste was a link or part of a web page, not the image itself. Right-click the image and choose \u201cCopy image\u201d, then paste again."
            : "Your clipboard doesn't contain an image. Copy an image or take a screenshot, then press Ctrl+V here.",
        );
        return;
      }
      e.preventDefault();
      stage(files, "paste");
    };
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("paste", onPaste);
      const at = pasteOwners.lastIndexOf(id);
      if (at >= 0) pasteOwners.splice(at, 1);
    };
  }, [id, stage]);

  const remove = (key: string) =>
    setStaged((prev) => {
      const gone = prev.find((s) => s.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return prev.filter((s) => s.key !== key);
    });

  const cancel = () => {
    staged.forEach((s) => URL.revokeObjectURL(s.url));
    setStaged([]);
    setNotice(null);
  };

  const ready = staged.filter((s) => !s.problem);
  const max = limit ?? Infinity;
  const accepted = ready.slice(0, Math.max(0, max));
  const overLimit = ready.length - accepted.length;

  async function importAll() {
    if (!accepted.length || busy) return;
    const files = accepted.map((s) => s.file);
    const rejected = staged.filter((s) => s.problem).map((s) => ({ name: s.file.name, status: "error" as const, error: s.problem! }));
    staged.forEach((s) => URL.revokeObjectURL(s.url));
    setStaged([]);
    setBusy(true);
    setUploads([...files.map((f) => ({ name: f.name, status: "uploading" as const })), ...rejected]);
    for (const [i, file] of files.entries()) {
      const res = await uploadOne(file, i);
      setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: res.ok ? "done" : "error", error: res.ok ? undefined : res.error } : x)));
    }
    setBusy(false);
    onFinished();
  }

  return (
    <div className="space-y-3" data-testid={testId}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const files = filesFromTransfer(e.dataTransfer);
          if (!files.length) {
            setNotice(
              hasOnlyLinkOrHtml(e.dataTransfer)
                ? "That was a link to an image, not the image file. Save or copy the image, then drop or paste it here."
                : "Nothing to import there. Drop image files from your computer.",
            );
            return;
          }
          stage(files, "drop");
        }}
        className={cn(
          "flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-6 text-center transition",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong",
        )}
      >
        <Upload className="mb-2 h-6 w-6 text-accent" />
        <p className="text-sm text-ink">{dropLabel}</p>
        <Button variant="secondary" size="sm" className="mt-2" disabled={busy} onClick={async () => stage(await pickFiles(multiple), "pick")}>
          {buttonLabel}
        </Button>
        <p className="mt-2 hidden items-center gap-1 text-xs text-ink-muted sm:flex">
          <ClipboardPaste className="h-3.5 w-3.5" /> Or copy an image and press <kbd className="rounded border border-line px-1">Ctrl</kbd>+
          <kbd className="rounded border border-line px-1">V</kbd> to paste it
        </p>
        <p className="mt-1 text-xs text-ink-faint">{hint}</p>
      </div>

      {notice && (
        <p className="text-sm text-danger" role="alert" data-testid="import-notice">
          {notice}
        </p>
      )}

      {staged.length > 0 && (
        <div className="rounded-2xl border border-line bg-bg-elevated/50 p-4" data-testid="import-preview" role="region" aria-label="Images to import">
          <p className="mb-3 text-sm text-ink">
            {staged.length === 1 ? "1 image" : `${staged.length} images`} ready to add to <span className="font-medium">{destination}</span>
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {staged.map((s) => (
              <li key={s.key} className="relative overflow-hidden rounded-xl border border-line" data-testid="import-preview-item">
                {/* Checkerboard behind the preview so transparency is visible. */}
                <div className="grid aspect-square place-items-center bg-[repeating-conic-gradient(#ffffff14_0_25%,transparent_0_50%)] bg-[length:16px_16px]">
                  {!s.problem && (
                    // eslint-disable-next-line @next/next/no-img-element -- local object URL preview, not a served asset
                    <img
                      src={s.url}
                      alt={`Preview of ${s.file.name}`}
                      className="max-h-full max-w-full object-contain"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        setStaged((prev) => prev.map((x) => (x.key === s.key ? { ...x, size: { w: img.naturalWidth, h: img.naturalHeight } } : x)));
                      }}
                      onError={() =>
                        setStaged((prev) =>
                          prev.map((x) => (x.key === s.key ? { ...x, problem: `This file couldn't be read as an image. ${UNSUPPORTED_IMAGE_MESSAGE}` } : x)),
                        )
                      }
                    />
                  )}
                  {s.problem && <XCircle className="h-8 w-8 text-danger" aria-hidden />}
                </div>
                <div className="px-2 py-1.5 text-xs">
                  <p className="truncate text-ink" title={s.file.name}>
                    {s.file.name}
                  </p>
                  {s.problem ? <p className="text-danger">{s.problem}</p> : <p className="text-ink-faint">{s.size ? `${s.size.w}×${s.size.h}` : "Loading preview…"}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => remove(s.key)}
                  className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white hover:bg-black/80"
                  aria-label={`Remove ${s.file.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          {overLimit > 0 && <p className="mt-3 text-xs text-danger">{limitMessage ?? `Only ${accepted.length} more can be added.`} The rest won&rsquo;t be imported.</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={importAll} disabled={!accepted.length || busy}>
              {accepted.length === 1 ? "Import image" : `Import ${accepted.length} images`}
            </Button>
            <Button size="sm" variant="ghost" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <UploadProgress items={uploads} />
    </div>
  );
}

/** Per-file progress and result lines (shared with single-slot uploads). */
export function UploadProgress({ items }: { items: UploadItem[] }) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1 text-sm" aria-live="polite" data-testid="upload-progress">
      {items.map((u, i) => (
        <li key={i} className="flex items-center gap-2">
          {u.status === "uploading" && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
          {u.status === "done" && <CheckCircle2 className="h-4 w-4 text-success" />}
          {u.status === "error" && <XCircle className="h-4 w-4 text-danger" />}
          <span className={cn(u.status === "error" ? "text-danger" : u.status === "done" ? "text-success" : "text-ink-muted")}>
            {u.name}
            {u.status === "done" && " uploaded"}
            {u.status === "error" && `: ${u.error}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
