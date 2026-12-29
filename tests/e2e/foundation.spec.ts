import { expect, test } from "@playwright/test";

test.describe("Phase 1 foundation (demo mode)", () => {
  test("landing → demo sign-in → dashboard → settings → sign out", async ({ page, isMobile }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Write your own anime series." })).toBeVisible();

    // Protected routes bounce to login and come back afterwards
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/login\?next=%2Fsettings/);
    await expect(page.getByRole("heading", { name: "Enter the demo" })).toBeVisible();
    await page.getByLabel("What should the characters call you?").fill("Aoi");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/settings$/);

    // Navigation reaches every main area
    await page.goto("/home");
    await expect(page.locator("main").getByText("Aoi", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your first story is waiting." })).toBeVisible();
    for (const [label, heading] of [
      ["Characters", "Characters"],
      ["Stories", "Stories"],
      ["Assets", "Assets"],
    ] as const) {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: label }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    }

    await expect(page.getByRole("navigation", { name: "Main" }).filter({ visible: true }).getByRole("link")).toHaveText(isMobile ? ["Home", "Stories", "Characters", "Assets"] : ["Home", "Stories", "Characters", "Assets", "Settings"]);
    for (const old of ["/scenarios", "/scenarios/new", "/explore"]) {
      await page.goto(old);
      await expect(page).toHaveURL(/\/stories$/);
    }

    // Settings persist (server-side) and the theme applies
    await page.goto("/settings");
    await page.getByLabel("Display name").fill("Aoi Mizuno");
    await page.getByLabel("Theme").selectOption("light");
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Display name")).toHaveValue("Aoi Mizuno");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // Only account, reading and sound settings: nothing about AI usage, credits, limits or keys
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Sign-in", "How you appear", "Theme and motion", "Text and pace", "Sound and music"]);
    expect(await main.innerText()).not.toMatch(/\bAI\b|credit|Claude|Anthropic|API key|usage|token/i);
    expect((await page.request.get("/admin/ai")).status()).toBe(404);

    // Sign out returns to landing and protects the app again
    const signOut = page.getByRole("button", { name: "Sign out" });
    await signOut.first().click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/home");
    await expect(page).toHaveURL(/\/login/);

    expect(errors, `page errors: ${errors.join("\n")}`).toEqual([]);
    if (isMobile) await expect(page.locator("body")).toBeVisible();
  });

  test("unauthenticated API calls are rejected", async ({ request }) => {
    const upload = await request.post("/api/assets/upload", { multipart: { target: "background" } });
    expect(upload.status()).toBe(401);
    const files = await request.get("/api/files/character-images/someone/x.png");
    expect(files.status()).toBe(401);
  });

  test("forged demo cookie is rejected", async ({ page, context }) => {
    await context.addCookies([{ name: "av_demo_session", value: "abc.def", url: "http://localhost:3100" }]);
    await page.goto("/home");
    await expect(page).toHaveURL(/\/login/);
  });
});
