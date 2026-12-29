"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, ImagePlus, Loader2, PencilLine, RefreshCw } from "lucide-react";
import { CharacterPicker, type PickableCharacter } from "@/components/characters/character-picker";
import { useUnsavedGuard } from "@/components/forms/use-unsaved-guard";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { pickFiles, uploadAsset } from "@/lib/assets/client-upload";
import { checkImportable } from "@/lib/assets/image-import";
import { createStoryAction } from "@/lib/scripts/actions";
import { cn } from "@/lib/utils/cn";

const STEPS = ["Story information", "Characters"];

/** Making a story: what it's about, who is in it, then straight to its script. */
export function NewStoryForm({ characters, initialCast = [] }: { characters: PickableCharacter[]; /** Selected from the start (a story begun from an asset pack). */ initialCast?: string[] }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [thumb, setThumb] = useState<{ file: File; url: string } | null>(null);
  const [made, setMade] = useState<PickableCharacter[]>([]);
  const [cast, setCast] = useState<string[]>(initialCast);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The story exists, but its thumbnail didn't arrive: trying again must not make a second story. */
  const [created, setCreated] = useState<string | null>(null);
  const url = useRef<string | null>(null);
  useEffect(() => () => (url.current ? URL.revokeObjectURL(url.current) : undefined), []);
  useUnsavedGuard(!busy && !created && !!(title.trim() || description.trim() || thumb));

  const setFile = (file: File | null) => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = file ? URL.createObjectURL(file) : null;
    setThumb(file ? { file, url: url.current! } : null);
  };
  const chooseThumb = async () => {
    const [file] = await pickFiles(false);
    if (!file) return;
    const check = checkImportable(file);
    if (!check.ok) return setError(check.reason);
    setError(null);
    setFile(file);
  };

  const go = (to: number) => {
    setError(null);
    setStep(to);
    window.scrollTo({ top: 0 });
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    let id = created;
    if (!id) {
      const res = await createStoryAction({ title, description, cast }).catch(() => ({ ok: false as const, error: "Can’t reach the server. Check your connection and try again." }));
      if (!res.ok) {
        setBusy(false);
        return setError(res.error);
      }
      id = res.data.id;
      setCreated(id);
    }
    if (thumb) {
      const up = await uploadAsset({ file: thumb.file, target: "story", storyId: id });
      if (!up.ok) {
        setBusy(false);
        return setError(`Your story was created, but its thumbnail wasn’t saved: ${up.error}`);
      }
    }
    router.replace(`/stories/${id}/edit`);
  };

  const all = [...made.filter((m) => !characters.some((c) => c.id === m.id)), ...characters];
  return (
    <div className="max-w-5xl" data-testid="new-story">
      <ol className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className={cn("flex items-center gap-2", i === step ? "text-ink" : "text-ink-muted")}>
            <span className={cn("grid h-6 w-6 place-items-center rounded-full border text-xs", i <= step ? "border-accent bg-accent text-accent-ink" : "border-line-strong")}>{i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) go(1);
          }}
        >
          <Panel className="grid gap-6 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="grid content-start gap-5">
              <Field label="Title" htmlFor="new-title">
                <Input id="new-title" value={title} maxLength={120} autoFocus required onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Description" htmlFor="new-description" hint="Optional. Shown on your story card.">
                <Textarea id="new-description" rows={5} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
              </Field>
            </div>
            <div className="grid content-start gap-2" role="group" aria-label="Thumbnail">
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-muted">Thumbnail</p>
              <button
                type="button"
                onClick={chooseThumb}
                aria-label={thumb ? "Change the thumbnail" : "Upload a thumbnail"}
                className="relative grid aspect-video w-full max-w-sm place-items-center overflow-hidden rounded-xl border border-dashed border-line-strong text-sm text-ink-muted transition hover:border-accent hover:text-ink"
              >
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local preview of a file that isn't uploaded yet
                  <img src={thumb.url} alt="Your thumbnail" className="absolute inset-0 h-full w-full object-cover object-[50%_20%]" />
                ) : (
                  <span className="grid justify-items-center gap-2">
                    <ImagePlus className="h-6 w-6" aria-hidden /> Upload a picture
                  </span>
                )}
              </button>
              {thumb ? (
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={chooseThumb}>
                    Replace
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setFile(null)}>
                    Remove
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-ink-faint">Optional. You can add or change it later.</p>
              )}
            </div>
          </Panel>
          <div className="mt-5 flex justify-end">
            <Button type="submit" size="lg" disabled={!title.trim()} icon={<ArrowRight className="h-4 w-4" />}>
              Choose characters
            </Button>
          </div>
        </form>
      ) : (
        <>
          <Panel className="p-5 sm:p-6">
            <h2 className="font-display text-xl text-ink">Who is in this story?</h2>
            <p className="mb-5 mt-1 text-sm text-ink-muted">They will be ready to speak in your script. You can change this at any time.</p>
            <CharacterPicker characters={all} selected={cast} onChange={setCast} onCreated={(c) => setMade((m) => [c, ...m])} />
          </Panel>
          <div className="sticky bottom-24 z-10 mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-strong p-3 lg:bottom-4">
            <Button variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => go(0)} disabled={busy || !!created}>
              Back
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {created && !busy && (
                <Button variant="ghost" onClick={() => router.replace(`/stories/${created}/edit`)}>
                  Continue without it
                </Button>
              )}
              <Button size="lg" onClick={create} disabled={busy} icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PencilLine className="h-4 w-4" />}>
                {busy ? "Opening the editor…" : created ? "Try the thumbnail again" : "Create story"}
              </Button>
            </div>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
