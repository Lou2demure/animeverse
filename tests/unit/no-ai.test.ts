import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Writing, saving, previewing and playing a story never uses AI, so none of
 * it can cost anything or need an API key. Walk every import from those
 * pages, screens and server actions, and fail on anything that leads to an AI
 * client. (lib/ai/types.ts only has the AIError class, for wording errors. Type-only imports are erased at build time, so they don't count.)
 */
const root = path.resolve(__dirname, "../..");
const FORBIDDEN = [/^src\/lib\/ai\/(?!types\.ts$)/, /^@anthropic-ai\//];

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(root, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return spec; // package
  for (const ext of ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]) {
    const p = base + ext;
    if (existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

function closure(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [path.join(root, entry)];
  while (stack.length) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.startsWith(root)) continue;
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:import|export)\s+(?!type\s)[^"';]*?from\s+["']([^"']+)["']|import\s*\(?\s*["']([^"']+)["']/g)) {
      const r = resolveImport(file, m[1] ?? m[2]);
      if (r) stack.push(r);
    }
  }
  return [...seen].map((f) => (f.startsWith(root) ? path.relative(root, f) : f));
}

describe("stories have no path to the AI", () => {
  it.each([
    "src/app/(app)/stories/page.tsx",
    "src/app/(app)/stories/[id]/edit/page.tsx",
    "src/app/(app)/home/page.tsx",
    "src/app/(app)/scenarios/[id]/page.tsx",
    "src/app/play/[id]/page.tsx",
    "src/app/replay/[id]/page.tsx",
    "src/lib/scripts/actions.ts",
    "src/lib/story/actions.ts",
    "src/lib/replay/actions.ts",
  ])("%s", (entry) => {
    const files = closure(entry);
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((f) => FORBIDDEN.some((re) => re.test(f)))).toEqual([]);
  });

  it("notices an import that does lead to the AI", () => {
    expect(closure("src/lib/services/characters.ts").some((f) => FORBIDDEN.some((re) => re.test(f)))).toBe(true);
  });
});
