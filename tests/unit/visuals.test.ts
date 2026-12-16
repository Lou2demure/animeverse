import { describe, expect, it } from "vitest";
import { scenarioInputSchema, toAssetKey, imageMetaSchema, type Background, type CharacterImage, type Illustration } from "@/lib/data/schemas";
import { buildVisualCatalog, describeCatalogForPrompt } from "@/lib/visuals/catalog";
import { resolveStage } from "@/lib/visuals/resolve";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const file = (p: string) => ({ storagePath: p, thumbnailPath: `${p}.thumb.webp`, width: 10, height: 10, contentType: "image/png", byteSize: 1, hasAlpha: true });

function img(id: number, meta: Partial<CharacterImage>): CharacterImage {
  return { ...imageMetaSchema.parse({ category: "expression", ...meta }), ...file(`u/c/${id}.png`), id: uuid(id), isPrimary: false, sortOrder: id, createdAt: "", ...meta } as CharacterImage;
}

const HIKARI = uuid(1);
const REN = uuid(2);
const ROOF = uuid(10);
const LIB = uuid(11);
const BG_ROOF = uuid(20);
const BG_CAFE = uuid(21);
const ILL = uuid(30);

const backgrounds: Background[] = [
  { id: BG_ROOF, name: "School rooftop at dusk", description: "", category: "custom", timeOfDay: "evening", tags: ["rooftop"], createdAt: "", updatedAt: "", ...file("u/backgrounds/r.png") },
  { id: BG_CAFE, name: "Corner café", description: "", category: "cafe", timeOfDay: "day", tags: [], createdAt: "", updatedAt: "", ...file("u/backgrounds/c.png") },
];
const illustrations: Illustration[] = [
  { id: ILL, name: "Confession", description: "", tags: [], characterIds: [HIKARI], createdAt: "", updatedAt: "", ...file("u/illustrations/i.png") },
];

const scenario = scenarioInputSchema.parse({
  title: "Academy",
  cast: [{ characterId: HIKARI }, { characterId: REN }],
  locations: [
    { id: ROOF, name: "Rooftop", backgroundId: BG_ROOF, isDefault: true },
    { id: LIB, name: "Library" },
  ],
  illustrationLinks: [{ illustrationId: ILL, trigger: "character_interaction", condition: "Hikari confesses", characterIds: [HIKARI] }],
});

const characters = [
  {
    id: HIKARI,
    name: "Hikari",
    images: [
      img(100, { category: "main", isPrimary: true, expression: null }),
      img(101, { expression: "happy" }),
      img(102, { expression: "angry" }),
      img(103, { expression: "happy", outfit: "swimsuit" }),
      img(104, { category: "reference_sheet", expression: null }),
    ],
  },
  { id: REN, name: "Ren", images: [] },
];

const catalog = buildVisualCatalog({ scenario, characters, backgrounds, illustrations });

describe("asset keys", () => {
  it("normalises free text", () => {
    expect(toAssetKey(" Shy Smile! ")).toBe("shy_smile");
    expect(toAssetKey("arms-crossed")).toBe("arms_crossed");
  });
});

describe("visual catalog", () => {
  it("lists only real assets with short refs, excluding reference sheets", () => {
    expect(catalog.locations.map((l) => l.ref)).toEqual(["L1", "L2"]);
    expect(catalog.characters[0].images.map((i) => i.id)).not.toContain(uuid(104));
    const text = describeCatalogForPrompt(catalog);
    expect(text).toContain("L1: Rooftop [default]");
    expect(text).toContain("C1: Hikari (expressions: neutral, angry, happy; outfits: swimsuit)");
    expect(text).toContain("I1: Confession");
    expect(text).not.toContain(BG_ROOF); // refs, not raw ids
  });
});

describe("resolveStage", () => {
  it("resolves exact matches by ref", () => {
    const s = resolveStage({ location: "L1", characters: [{ character: "C1", expression: "angry" }] }, catalog);
    expect(s.background).toMatchObject({ id: BG_ROOF, fallback: "none" });
    expect(s.characters[0]).toMatchObject({ characterId: HIKARI, position: "center", match: "exact" });
    expect(s.characters[0].image?.id).toBe(uuid(102));
    expect(s.warnings).toEqual([]);
  });

  it("finds the closest expression and prefers the default outfit", () => {
    const s = resolveStage({ characters: [{ character: "Hikari", expression: "Grinning" }] }, catalog);
    expect(s.characters[0].match).toBe("closest");
    expect(s.characters[0].image?.id).toBe(uuid(101)); // happy, not the swimsuit variant
  });

  it("honours a requested outfit", () => {
    const s = resolveStage({ characters: [{ character: HIKARI, expression: "happy", outfit: "Swimsuit" }] }, catalog);
    expect(s.characters[0].image?.id).toBe(uuid(103));
  });

  it("falls back to the neutral portrait when nothing is close", () => {
    const s = resolveStage({ characters: [{ character: "C1", expression: "embarrassed" }] }, catalog);
    expect(s.characters[0].match).toBe("neutral");
    expect(s.characters[0].image?.id).toBe(uuid(100));
  });

  it("keeps a character with no art on stage with no image", () => {
    const s = resolveStage({ characters: [{ character: "C2", expression: "happy" }] }, catalog);
    expect(s.characters[0]).toMatchObject({ name: "Ren", image: null, match: "none" });
  });

  it("drops invented ids and names", () => {
    const s = resolveStage(
      { location: "L9", background: "B-fake", illustration: "I7", characters: [{ character: "C9" }, { character: "Sakura" }] },
      catalog,
    );
    expect(s.characters).toEqual([]);
    expect(s.illustration).toBeNull();
    expect(s.background.id).toBe(BG_ROOF); // default location
    expect(s.warnings).toHaveLength(5);
  });

  it("falls back from a location without a background to the default one", () => {
    const s = resolveStage({ location: "Library" }, catalog);
    expect(s.locationName).toBe("Library");
    expect(s.background).toMatchObject({ id: BG_ROOF, fallback: "default_location" });
  });

  it("uses a gradient when there are no backgrounds at all", () => {
    const empty = buildVisualCatalog({ scenario: { ...scenario, locations: [] }, characters, backgrounds: [], illustrations });
    expect(resolveStage({ location: "L1" }, empty).background).toEqual({ id: null, name: null, src: null, fallback: "gradient" });
  });

  it("lays out several characters without collisions", () => {
    const s = resolveStage(
      { characters: [{ character: "C1", position: "center" }, { character: "C2", position: "center" }, { character: "C1" }] },
      catalog,
    );
    expect(s.characters.map((c) => c.position)).toEqual(["center", "left"]); // duplicate C1 removed
  });

  it("shows play-once illustrations only once", () => {
    expect(resolveStage({ illustration: "I1" }, catalog).illustration?.id).toBe(ILL);
    expect(resolveStage({ illustration: "I1" }, catalog, { shownIllustrationIds: [ILL] }).illustration).toBeNull();
  });

  it("never throws on garbage", () => {
    for (const junk of [null, 42, "x", { characters: "no" }, { characters: [{}] }]) {
      expect(() => resolveStage(junk, catalog)).not.toThrow();
    }
  });
});

describe("scenario visuals validation", () => {
  it("rejects two default locations and triggers outside the cast", () => {
    const bad = scenarioInputSchema.safeParse({
      title: "x",
      locations: [
        { id: ROOF, name: "a", isDefault: true },
        { id: LIB, name: "b", isDefault: true },
      ],
      illustrationLinks: [{ illustrationId: ILL, condition: "c", characterIds: [HIKARI] }],
    });
    expect(bad.success).toBe(false);
    const messages = bad.error!.issues.map((i) => i.message).join(" | ");
    expect(messages).toContain("Only one location can be the default");
    expect(messages).toContain("only name characters in the cast");
  });
});
