import { expect, test, type Page, type Route } from "@playwright/test";
import { stubExternalPage } from "./commercial-fixtures";

const IDP_URL = "https://idp.acme.example/authorize?client_id=omnidesk&state=s1";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/** Signed-out API: login enforces SSO for acme.example, and only acme.example has SSO. */
async function mockSignedOut(page: Page) {
  const calls: { path: string; body: unknown }[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (request.method() !== "GET") calls.push({ path, body: request.postDataJSON?.() ?? null });
    if (path === "/meta") {
      return json(route, {
        name: "OmniDesk AI",
        version: "0.2.0",
        environment: "test",
        features: { email_verification_required: true, oauth_providers: [], registration_open: true },
        modules: [],
      });
    }
    if (path === "/auth/login") {
      return json(route, { code: "sso_required", detail: "Your organization requires signing in with single sign-on." }, 403);
    }
    if (path === "/auth/sso/start") {
      const email = String((request.postDataJSON() as { email: string }).email);
      if (email.endsWith("@acme.example")) return json(route, { url: IDP_URL });
      return json(route, { code: "sso_not_configured", detail: "Single sign-on is not set up for this email domain." }, 404);
    }
    if (path === "/auth/refresh") return json(route, { code: "not_authenticated" }, 401);
    return json(route, { code: "not_found" }, 404);
  });
  await stubExternalPage(page, "https://idp.acme.example/**", "Acme identity provider");
  return calls;
}

test.describe("Sign in with SSO", () => {
  test("password sign-in on an SSO-enforced domain switches to SSO, prefilled", async ({ page }) => {
    const calls = await mockSignedOut(page);
    await page.goto("/login");
    await page.getByLabel("Email").fill("ada@acme.example");
    await page.getByLabel("Password", { exact: true }).fill("Correct-Horse-42");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page.getByRole("heading", { name: "Sign in with SSO" })).toBeVisible();
    await expect(page.getByText("Your organization requires single sign-on.")).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveValue("ada@acme.example");
    await page.getByRole("button", { name: "Continue with SSO" }).click();
    await expect(page).toHaveURL(IDP_URL);
    expect(calls.map((c) => c.path)).toEqual(["/auth/login", "/auth/sso/start"]);
  });

  test("SSO option from the login page; unknown domains get an inline message", async ({ page }) => {
    await mockSignedOut(page);
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in with SSO" }).click();
    await page.getByLabel("Work email").fill("bob@nowhere.example");
    await page.getByRole("button", { name: "Continue with SSO" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("Single sign-on isn't set up for this email domain");
    await page.getByRole("button", { name: "Back to other sign-in options" }).click();
    await expect(page.getByRole("heading", { name: "Sign in to OmniDesk" })).toBeVisible();
  });

  test("errors from the SSO callback are explained on the SSO form", async ({ page }) => {
    await mockSignedOut(page);
    await page.goto("/login?error=sso_domain_mismatch");
    await expect(page.getByRole("heading", { name: "Sign in with SSO" })).toBeVisible();
    await expect(page.locator("form").getByRole("alert")).toContainText("outside your organization's verified domains");
  });
});
