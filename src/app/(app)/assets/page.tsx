import type { Metadata } from "next";
import Link from "next/link";
import { HardDrive, UserRoundPlus } from "lucide-react";
import { CharacterArt } from "@/components/assets/character-art";
import { formatBytes } from "@/lib/utils/format";
import { LibraryManager } from "@/components/assets/library-manager";
import { AudioLibrary } from "@/components/audio/audio-library";
import { MAX_AUDIO_FILES, MAX_AUDIO_TOTAL_BYTES, isLibrarySound } from "@/lib/audio/schemas";
import { SceneObjects } from "@/components/assets/scene-objects";
import { isInLibrary } from "@/lib/data/schemas";
import { PackManager } from "@/components/assets/pack-manager";
import { PageHeader } from "@/components/layout/page-header";
import { AssetImage } from "@/components/ui/asset-image";
import { ButtonLink } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { requireSession } from "@/lib/auth/session";
import { cn } from "@/lib/utils/cn";
import { assetUrl, thumbUrl } from "@/lib/visuals/urls";

/** "Describe with AI" runs as a server action on this page; give it room on Vercel. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Assets" };

const TABS = [
  { id: "characters", label: "Character art" },
  { id: "backgrounds", label: "Backgrounds" },
  { id: "illustrations", label: "Illustrations" },
  { id: "audio", label: "Audio" },
  { id: "packs", label: "Packs" },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default async function AssetsPage({ searchParams }: PageProps<"/assets">) {
  const { repo } = await requireSession();
  const sp = await searchParams;
  const tab: TabId = TABS.find((t) => t.id === sp.tab)?.id ?? "characters";

  const [characters, imagesByCharacter, backgrounds, allIllustrations, usage, packs, audio] = await Promise.all([
    repo.listCharacters({ limit: 500 }),
    repo.listAllCharacterImages(),
    repo.listLibraryAssets("background"),
    repo.listLibraryAssets("illustration"),
    repo.listAssetUsage(),
    repo.listAssetPacks(),
    // The audio library needs migration 0023; until it's applied the tab says so instead of breaking the page.
    repo.listAudioAssets().then(
      (a) => ({ ok: true as const, assets: a }),
      (err) => {
        console.error("[assets] audio library unavailable", err);
        return { ok: false as const, assets: [] };
      },
    ),
  ]);

  // Images that were only put on a scene are kept apart from the library.
  const illustrations = allIllustrations.filter(isInLibrary);
  const objects = allIllustrations.filter((i) => !isInLibrary(i));
  const allImages = Object.values(imagesByCharacter).flat();
  // Clips from the removed character voices are kept; they only count toward storage here.
  const library = audio.assets.filter(isLibrarySound);
  const voiceClips = audio.assets.filter((a) => a.category === "voice");
  const dialogueFiles = audio.assets.filter((a) => a.category === "dialogue");
  const files = allImages.length + backgrounds.length + allIllustrations.length + audio.assets.length;
  const bytes = [...allImages, ...backgrounds, ...allIllustrations].reduce((n, a) => n + (a.byteSize ?? 0), 0) + audio.assets.reduce((n, a) => n + a.byteSize, 0);
  const counts: Record<TabId, number> = {
    characters: allImages.length,
    backgrounds: backgrounds.length,
    illustrations: illustrations.length,
    audio: library.length,
    packs: packs.length,
  };
  const selectedId = typeof sp.character === "string" && characters.some((c) => c.id === sp.character) ? sp.character : characters[0]?.id;
  const selected = characters.find((c) => c.id === selectedId);
  const charOptions = characters.map((c) => ({ id: c.id, name: c.name }));

  return (
    <>
      <PageHeader
        kicker="Visual assets"
        title="Assets"
        description="All the artwork and sound your stories use: character expressions, poses and outfits, backgrounds, cinematic illustrations, music and sound effects. You upload it once and use it in any story."
        actions={
          <Badge className="h-9 px-3" aria-label="Storage used">
            <HardDrive className="h-3.5 w-3.5" /> {files} files · {formatBytes(bytes)}
          </Badge>
        }
      />

      <div role="tablist" aria-label="Asset types" className="mb-6 flex w-fit max-w-full gap-1 overflow-x-auto rounded-2xl border border-line p-1">
        {TABS.map((t) => (
          <Link
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            href={`/assets?tab=${t.id}`}
            className={cn(
              "whitespace-nowrap rounded-xl px-4 py-2 text-sm transition",
              tab === t.id ? "bg-accent text-accent-ink" : "text-ink-muted hover:bg-line hover:text-ink",
            )}
          >
            {t.label} <span className="opacity-70">({counts[t.id]})</span>
          </Link>
        ))}
      </div>

      {tab === "characters" &&
        (characters.length === 0 ? (
          <EmptyState
            icon={<UserRoundPlus className="h-8 w-8" />}
            title="No characters yet"
            body="Create a character first, then upload their portrait, expressions, poses and outfits here."
            action={<ButtonLink href="/characters/new">Create a character</ButtonLink>}
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
            <nav aria-label="Characters" className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
              {characters.map((c) => (
                <Link
                  key={c.id}
                  href={`/assets?tab=characters&character=${c.id}`}
                  aria-current={c.id === selectedId ? "true" : undefined}
                  className={cn(
                    "flex shrink-0 items-center gap-3 rounded-xl border px-3 py-2 text-sm transition",
                    c.id === selectedId ? "border-accent bg-accent-soft text-ink" : "border-line text-ink-muted hover:border-accent hover:text-ink",
                  )}
                >
                  <AssetImage
                    src={assetUrl("character-images", c.primaryImagePath)}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-full"
                    fallback={<span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-violet/30 font-display">{c.name.slice(0, 1)}</span>}
                  />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="text-xs text-ink-faint">{imagesByCharacter[c.id]?.length ?? 0}</span>
                </Link>
              ))}
            </nav>
            {selected && (
              <Panel className="p-5 sm:p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2 className="font-display text-2xl font-semibold">{selected.name}</h2>
                  <Link href={`/characters/${selected.id}`} className="text-sm text-accent hover:underline">
                    View profile
                  </Link>
                </div>
                <CharacterArt
                  key={selected.id}
                  characterId={selected.id}
                  characterName={selected.name}
                  images={imagesByCharacter[selected.id] ?? []}
                  otherCharacters={charOptions.filter((c) => c.id !== selected.id)}
                />
              </Panel>
            )}
          </div>
        ))}

      {tab === "backgrounds" && <LibraryManager kind="background" assets={backgrounds} usage={usage} characters={charOptions} />}
      {tab === "illustrations" && (
        <>
          <LibraryManager kind="illustration" assets={illustrations} usage={usage} characters={charOptions} />
          {objects.length > 0 && <SceneObjects objects={objects.map((o) => ({ id: o.id, name: o.name, thumb: thumbUrl("scene-assets", o) }))} />}
        </>
      )}
      {tab === "audio" &&
        (audio.ok ? (
          <AudioLibrary
            assets={library}
            usage={{
              files: library.length,
              bytes: audio.assets.reduce((n, a) => n + a.byteSize, 0),
              voiceClips: voiceClips.length,
              voiceBytes: voiceClips.reduce((n, a) => n + a.byteSize, 0),
              dialogueFiles: dialogueFiles.length,
              dialogueBytes: dialogueFiles.reduce((n, a) => n + a.byteSize, 0),
              maxFiles: MAX_AUDIO_FILES,
              maxBytes: MAX_AUDIO_TOTAL_BYTES,
            }}
          />
        ) : (
          <EmptyState icon={<HardDrive className="h-8 w-8" />} title="Audio isn't available yet" body="The audio library needs a database update (migration 0023). Your images and stories are not affected." />
        ))}
      {tab === "packs" && (
        <PackManager
          packs={packs}
          library={{
            character: characters.map((c) => ({ id: c.id, name: c.name, thumb: assetUrl("character-images", c.primaryImagePath) })),
            background: backgrounds.map((b) => ({ id: b.id, name: b.name, thumb: thumbUrl("scene-assets", b) })),
            illustration: illustrations.map((i) => ({ id: i.id, name: i.name, thumb: thumbUrl("scene-assets", i) })),
          }}
        />
      )}
    </>
  );
}
