import { describe, expect, it } from "vitest";
import { characterInputSchema, scenarioInputSchema } from "@/lib/data/schemas";
import { buildVisualCatalog } from "@/lib/visuals/catalog";
import {
  DEFAULT_CHARACTER_DISPLAY,
  SCALE_RANGE,
  SPRITE_BASE_HEIGHT,
  autoNameColor,
  parseCharacterDisplay,
  parseLocationDisplay,
  placeSprite,
} from "@/lib/visuals/display";
import { POSITION_X, resolveStage } from "@/lib/visuals/resolve";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const L = "33333333-3333-4333-8333-333333333333";

describe("character display settings", () => {
  it("old characters and scenarios without settings get defaults", () => {
    const c = characterInputSchema.parse({ name: "Hikari" });
    expect(c.display).toEqual(DEFAULT_CHARACTER_DISPLAY);
    const s = scenarioInputSchema.parse({ title: "T", locations: [{ id: L, name: "Roof" }] });
    expect(s.dialogueTheme).toBeNull();
    expect(s.locations[0].characterDisplay).toEqual({});
  });

  it("defaults make sprites bigger than before and keep them on the bottom edge", () => {
    const p = placeSprite(undefined, undefined, 50);
    expect(p.heightPct).toBe((SPRITE_BASE_HEIGHT * SCALE_RANGE.default) / 100);
    expect(p.heightPct).toBeGreaterThan(88); // the old fixed sprite box height
    expect(p.y).toBe(0);
  });

  it("parsing is lenient: bad fields fall back one by one", () => {
    expect(parseCharacterDisplay({ scale: 999, x: 30, theme: "nope", nameColor: "#112233" })).toEqual({
      ...DEFAULT_CHARACTER_DISPLAY,
      x: 30,
      nameColor: "#112233",
    });
    expect(parseCharacterDisplay(null)).toEqual(DEFAULT_CHARACTER_DISPLAY);
    expect(parseLocationDisplay({ [A]: { scale: 150 }, "not-a-uuid": { scale: 120 }, [B]: {} })).toEqual({ [A]: { scale: 150 } });
  });

  it("placement: scene override → character default → story slot", () => {
    const d = { ...DEFAULT_CHARACTER_DISPLAY, scale: 130, x: 27 };
    expect(placeSprite(d, undefined, 70)).toMatchObject({ scale: 130, x: 27 });
    expect(placeSprite(d, { x: 80, y: 10 }, 70)).toMatchObject({ scale: 130, x: 80, y: 10 });
    expect(placeSprite(DEFAULT_CHARACTER_DISPLAY, undefined, 70).x).toBe(70);
  });

  it("the resolver applies each character's own settings and the location's overrides", () => {
    const catalog = buildVisualCatalog({
      scenario: {
        cast: [
          { characterId: A, role: "main", relationshipToProtagonist: "friends", relationshipNotes: "", presentAtStart: true },
          { characterId: B, role: "main", relationshipToProtagonist: "friends", relationshipNotes: "", presentAtStart: true },
        ],
        locations: [{ id: L, name: "Roof", description: "", backgroundId: null, isDefault: true, characterDisplay: { [B]: { scale: 160 } } }],
        illustrationLinks: [],
        dialogueTheme: "mint",
      },
      characters: [
        { id: A, name: "Aoi", images: [], display: { scale: 140, x: 25, theme: "midnight" } },
        { id: B, name: "Rin", images: [] },
      ],
      backgrounds: [],
      illustrations: [],
    });
    expect(catalog.theme).toBe("mint");
    const stage = resolveStage({ location: "L1", characters: [{ character: "C1" }, { character: "C2" }] }, catalog);
    const [a, b] = stage.characters;
    expect(a.placement).toMatchObject({ scale: 140, x: 25 });
    expect(a.theme).toBe("midnight");
    expect(b.placement.scale).toBe(160);
    expect(b.placement.x).toBe(POSITION_X[b.position]);
    expect(b.nameColor).toBe(autoNameColor(1));
  });
});
