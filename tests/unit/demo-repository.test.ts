import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DemoRepository } from "@/lib/data/demo-repository";
import { defaultSettings } from "@/lib/data/types";

const dir = mkdtempSync(path.join(os.tmpdir(), "av-demo-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const A = "aaaaaaaa-0000-0000-0000-000000000001";
const B = "bbbbbbbb-0000-0000-0000-000000000002";

describe("DemoRepository", () => {
  it("creates a default profile", async () => {
    const repo = new DemoRepository(A, "Rin", dir);
    const p = await repo.getProfile();
    expect(p.displayName).toBe("Rin");
    expect(p.settings).toEqual(defaultSettings);
    expect(await repo.counts()).toEqual({ characters: 0, scenarios: 0, stories: 0 });
  });

  it("persists profile updates across instances and validates settings", async () => {
    await new DemoRepository(A, "Rin", dir).updateProfile({ displayName: "Rin S.", settings: { theme: "light", textSpeed: 80 } });
    const p = await new DemoRepository(A, "ignored", dir).getProfile();
    expect(p.displayName).toBe("Rin S.");
    expect(p.settings.theme).toBe("light");
    expect(p.settings.textSpeed).toBe(80);
    expect(p.settings.showRelationshipHud).toBe(false);
    await expect(
      new DemoRepository(A, "x", dir).updateProfile({ settings: { textSpeed: 9999 } }),
    ).rejects.toThrow();
  });

  it("isolates users", async () => {
    const b = await new DemoRepository(B, "Kai", dir).getProfile();
    expect(b.displayName).toBe("Kai");
    expect(b.settings.theme).toBe("dark");
  });

  it("serialises concurrent writes", async () => {
    const repo = new DemoRepository(B, "Kai", dir);
    await Promise.all(Array.from({ length: 10 }, (_, i) => repo.updateProfile({ settings: { textSpeed: i * 5 } })));
    const p = await repo.getProfile();
    expect(p.settings.textSpeed % 5).toBe(0);
  });

  it("rejects path-traversal user ids", () => {
    expect(() => new DemoRepository("../../etc/passwd", "x", dir)).toThrow();
  });
});
