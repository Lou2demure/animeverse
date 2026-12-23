import { expect, test } from "@playwright/test";

test.describe("AI cost controls (demo mode)", () => {
  test("credits, own-key panel and the admin dashboard", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/login?next=%2Fsettings");
    await page.getByLabel("What should the characters call you?").fill("Ren");
    await page.getByRole("button", { name: "Enter demo" }).click();
    await expect(page).toHaveURL(/\/settings$/);

    // Players see their credits; own keys are off without an encryption secret.
    await expect(page.getByTestId("ai-credits")).toContainText("credits");
    await expect(page.getByTestId("credit-balance")).toHaveText(/\d/);
    await expect(page.getByTestId("own-key")).toContainText("turned off");
    await expect(page.locator("#storyteller option[value=byok]")).toBeDisabled();

    // Dashboard: KPIs, pause and resume, controls.
    await page.getByRole("link", { name: "AI cost dashboard" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "AI costs" })).toBeVisible();
    await expect(page.getByTestId("ai-kpis")).toContainText("Remaining monthly budget");
    await expect(page.getByTestId("ai-status")).toContainText("Running");

    await page.getByPlaceholder("Reason (optional)").fill("e2e check");
    await page.getByRole("button", { name: "Pause hosted AI" }).click();
    await expect(page.getByTestId("ai-status")).toContainText("Paused");
    await expect(page.getByTestId("ai-status")).toContainText("e2e check");

    // The rest of the site keeps working while hosted AI is paused.
    await page.goto("/settings");
    await expect(page.getByTestId("ai-credits")).toContainText("paused");
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/admin/ai");
    await page.getByRole("button", { name: "Resume hosted AI" }).click();
    await expect(page.getByTestId("ai-status")).toContainText("Running");

    await page.getByLabel("Monthly budget (USD)").fill("42");
    await page.getByLabel("analyze_reference_image").fill("claude-sonnet-5-5");
    await page.getByRole("button", { name: "Save controls" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Monthly budget (USD)")).toHaveValue("42");
    await expect(page.getByLabel("analyze_reference_image")).toHaveValue("claude-sonnet-5-5");

    // Put it back for other tests.
    await page.getByLabel("analyze_reference_image").fill("");
    await page.getByLabel("Monthly budget (USD)").fill("20");
    await page.getByRole("button", { name: "Save controls" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Settings saved" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
