import { expect, test } from "@playwright/test";
import { mockCommercialApi } from "./commercial-fixtures";
import { mockApi, WS_ID } from "./fixtures";

/* Runs in the 360px "mobile-360" project (file name matches /responsive\.spec\.ts/). */

async function overflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("analytics fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockCommercialApi(page);
  await page.goto(`/w/${WS_ID}/analytics?days=90`);
  await expect(page.getByRole("img", { name: /^AI requests: .* over 90 days/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Top tools" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("billing fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockCommercialApi(page, { plan: "professional", managedBy: "stripe" });
  await page.goto(`/w/${WS_ID}/billing`);
  await expect(page.getByRole("cell", { name: "OD-0001", exact: true })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("admin panel fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockCommercialApi(page, { platformAdmin: true });
  await page.goto("/admin");
  await expect(page.getByRole("list", { name: "Key figures" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await page.goto("/admin?tab=workspaces");
  await expect(page.getByRole("button", { name: /Corp Team/ })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await page.goto("/admin?tab=users");
  await expect(page.getByRole("button", { name: "Suspend ana@corp.example" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("SSO settings fit a 360px screen", async ({ page }) => {
  await mockApi(page);
  const state = await mockCommercialApi(page);
  state.sso.domains = [
    {
      id: "d1",
      domain: "a-very-long-subdomain-name.acme-corporation.example",
      verified: false,
      verified_at: null,
      last_checked_at: null,
      txt_name: "_omnidesk-challenge.a-very-long-subdomain-name.acme-corporation.example",
      txt_value: "omnidesk-domain-verification=Zx9_long_token_value_for_layout_testing_000",
    },
  ];
  await page.goto(`/w/${WS_ID}/settings?tab=sso`);
  await expect(page.getByText("omnidesk-domain-verification=Zx9_long_token_value_for_layout_testing_000")).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});
