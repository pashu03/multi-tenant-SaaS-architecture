import { expect, test } from "@playwright/test";
import { mockCommercialApi } from "./commercial-fixtures";
import { mockApi, WS_ID } from "./fixtures";

test.describe("Settings: single sign-on and support access", () => {
  test("verify a domain and connect an OIDC provider", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockCommercialApi(page);
    await page.goto(`/w/${WS_ID}/settings?tab=sso`);

    await expect(page.getByRole("tab", { name: "Single sign-on", selected: true })).toBeVisible();
    await page.getByLabel("Add a domain").fill("@Acme.example");
    await page.getByRole("button", { name: "Add domain" }).click();
    const domain = page.getByRole("listitem", { name: "acme.example" });
    await expect(domain).toContainText("Not verified");
    await expect(domain).toContainText("_omnidesk-challenge.acme.example");
    await expect(domain).toContainText("omnidesk-domain-verification=tok123");
    await expect(domain.getByRole("button", { name: "Copy value" })).toBeVisible();

    await domain.getByRole("button", { name: "Verify" }).click();
    await expect(domain.getByRole("alert")).toContainText("No TXT record");
    await domain.getByRole("button", { name: "Verify" }).click();
    await expect(domain).toContainText("Verified");

    await page.getByLabel("Issuer URL").fill("https://login.acme.example");
    await page.getByLabel("Client ID").fill("omnidesk-client");
    await page.getByLabel("Client secret").fill("s3cret-value");
    await page.getByRole("switch", { name: "Require SSO for verified domains" }).click();
    await expect(page.getByText(/Workspace owners are exempt/)).toBeVisible();
    await page.getByRole("button", { name: "Connect provider" }).click();
    await expect(page.getByText("Single sign-on saved.")).toBeVisible();
    await expect(page.getByLabel("Client secret")).toHaveAttribute("placeholder", /saved/);
    await expect(page.getByLabel("Client secret")).toHaveValue("");

    expect(state.calls.find((c) => c.method === "PUT")?.body).toEqual({
      issuer: "https://login.acme.example",
      client_id: "omnidesk-client",
      client_secret: "s3cret-value",
      default_role: "member",
      enabled: true,
      enforce: true,
    });
    expect(errors).toEqual([]);
  });

  test("SSO unavailable on the current plan is explained, not hidden", async ({ page }) => {
    await mockApi(page);
    await mockCommercialApi(page, { ssoAvailable: false });
    await page.goto(`/w/${WS_ID}/settings?tab=sso`);
    await expect(page.getByText("Single sign-on is not included in the Free plan.")).toBeVisible();
    await expect(page.getByLabel("Add a domain")).toHaveCount(0);
    await expect(page.getByLabel("Issuer URL")).toBeDisabled();
  });

  test("owner approves a support-access request", async ({ page }) => {
    await mockApi(page);
    const state = await mockCommercialApi(page);
    await page.goto(`/w/${WS_ID}/settings?tab=support`);
    const request = page.getByRole("listitem", { name: "Request from Sam Support" }).first();
    await expect(request).toContainText("Waiting for approval");
    await expect(request).toContainText("ticket 1234");
    await request.getByRole("button", { name: "Approve for 4 h" }).click();
    await expect(page.getByText("Access approved for 4 h.")).toBeVisible();
    await expect(request).toContainText("Active");
    await expect(request).toContainText(/h left|min left/);
    await expect(request.getByRole("button", { name: "Revoke access now" })).toBeVisible();
    expect(state.calls).toContainEqual({ method: "POST", path: `/workspaces/${WS_ID}/support-access/g1/approve`, body: null });
  });
});
