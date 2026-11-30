import { expect, test } from "@playwright/test";

test.describe("landing motion", () => {
  test("3D hero and GSAP reveals load without errors and leave all content visible", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console: ${m.text()}`);
    });

    await page.goto("/", { waitUntil: "networkidle" });
    // three.js scene is mounted (lazy-loaded) and marked ready.
    await expect(page.locator("canvas")).toHaveCount(1);
    await expect(page.locator("[data-ready=true]")).toHaveCount(1);

    // Hero intro finishes with every item fully shown (regression: CTA buttons with
    // CSS transitions used to stay at opacity 0).
    await page.waitForTimeout(4500);
    const heroFaded = await page.$$eval(
      "[data-hero-item], [data-hero-item] > *, [data-hero-word], [data-hero-line]",
      (els) => els.filter((el) => Number(getComputedStyle(el).opacity) < 0.99).length,
    );
    expect(heroFaded).toBe(0);
    await expect(page.locator("[data-hero-item='cta']").getByRole("link", { name: /Get started free/ })).toBeVisible();

    // Off-screen sections are never visibility:hidden (stay accessible before scrolling).
    const invisible = await page.$$eval("[data-reveal], [data-stagger] > *", (els) =>
      els.filter((el) => getComputedStyle(el).visibility === "hidden").length,
    );
    expect(invisible).toBe(0);

    // After scrolling through, every revealed element ends fully opaque.
    for (let y = 0; y < 12; y++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(1200);
    const faded = await page.$$eval("[data-reveal], [data-stagger] > *", (els) =>
      els.filter((el) => Number(getComputedStyle(el).opacity) < 0.99).length,
    );
    expect(faded).toBe(0);
    expect(errors).toEqual([]);
  });

  test("reduced motion skips animations and shows content immediately", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const faded = await page.$$eval("[data-hero-word], [data-reveal]", (els) =>
      els.filter((el) => Number(getComputedStyle(el).opacity) < 0.99).length,
    );
    expect(faded).toBe(0);
  });
});

test("register explains when the API server is unreachable (proxy 5xx without JSON)", async ({ page }) => {
  await page.route("**/api/v1/auth/register", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "Internal Server Error" }),
  );
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Proxy Check");
  await page.getByLabel(/email/i).fill("proxy-check@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Tr1cky-Orbit-Lamp-92");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Can't reach the OmniDesk API")).toBeVisible();
});
