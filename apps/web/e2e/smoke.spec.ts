import { expect, test } from "@playwright/test";

test.describe("public pages", () => {
  test("landing page renders hero, honest preview label and pricing state", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Connect Anything. Control Everything.");
    await expect(page.getByText("Illustrative preview · sample data")).toBeVisible();
    // Pricing either lists plans from the API or shows the graceful unavailable state.
    const pricing = page.locator("#pricing");
    await expect(pricing.getByText(/Pricing unavailable|\/ month/).first()).toBeVisible();
  });

  test("login validates input client-side", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in to OmniDesk" })).toBeVisible();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByText("Enter a valid email address")).toBeVisible();
    await expect(page.getByText("Enter your password")).toBeVisible();
  });

  test("register enforces the password policy", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("Full name").fill("Ada Lovelace");
    await page.getByLabel("Work email").fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText("Use at least 8 characters")).toBeVisible();
  });

  test("protected routes redirect to sign in", async ({ page }) => {
    await page.goto("/w/some-workspace/mcp-servers");
    await expect(page).toHaveURL(/\/login\?next=%2Fw%2Fsome-workspace%2Fmcp-servers/);
  });
});
