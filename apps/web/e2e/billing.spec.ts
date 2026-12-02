import { expect, test } from "@playwright/test";
import { CHECKOUT_URL, mockCommercialApi, PORTAL_URL, stubExternalPage } from "./commercial-fixtures";
import { mockApi, WS_ID } from "./fixtures";

test.describe("Billing & Subscription", () => {
  test("without Stripe: calm notice, usage meters, purchases disabled", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    await mockCommercialApi(page, { stripeEnabled: false });
    await page.goto(`/w/${WS_ID}/billing`);

    await expect(page.getByRole("heading", { name: "Billing & Subscription", level: 1 })).toBeVisible();
    await expect(page.getByText("Online payments aren't configured on this server")).toBeVisible();
    const usage = page.getByRole("list", { name: "Usage" });
    await expect(usage.getByText("85 / 100")).toBeVisible();
    await expect(usage.getByText("85% used.")).toBeVisible();
    await expect(usage.getByText(/Over the limit: existing items keep working/)).toBeVisible();
    await expect(usage.getByText("4 / Unlimited")).toBeVisible();

    await expect(page.getByRole("button", { name: "Upgrade to Professional" })).toBeDisabled();
    await expect(page.getByRole("group", { name: "Free plan" }).getByRole("button", { name: "Current plan" })).toBeDisabled();
    await expect(page.getByRole("group", { name: "Enterprise plan" })).toContainText("Arranged with the OmniDesk team");
    await expect(page.getByRole("group", { name: "Enterprise plan" })).toContainText("Custom");
    // No billing account yet: no portal button or invoices.
    await expect(page.getByRole("button", { name: /Manage payment method/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Invoices" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("upgrading starts Stripe Checkout", async ({ page }) => {
    await mockApi(page);
    const state = await mockCommercialApi(page);
    await stubExternalPage(page, "https://checkout.stripe.test/**", "Stripe Checkout");
    await page.goto(`/w/${WS_ID}/billing`);

    await page.getByRole("button", { name: "Upgrade to Professional" }).click();
    await expect(page).toHaveURL(CHECKOUT_URL);
    await expect(page.getByRole("heading", { name: "Stripe Checkout" })).toBeVisible();
    expect(state.calls).toContainEqual({ method: "POST", path: `/workspaces/${WS_ID}/billing/checkout`, body: { plan_key: "professional" } });
  });

  test("paid plan: return toast, switch in place, cancel and resume, invoices, portal", async ({ page }) => {
    await mockApi(page);
    const state = await mockCommercialApi(page, { plan: "professional", managedBy: "stripe" });
    await stubExternalPage(page, "https://billing.stripe.test/**", "Stripe Customer Portal");
    await page.goto(`/w/${WS_ID}/billing?checkout=success`);

    await expect(page.getByText(/Payment received/)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}/billing$`));
    await expect(page.getByText("Paid through Stripe")).toBeVisible();
    await expect(page.getByRole("cell", { name: "OD-0001", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open invoice OD-0001" })).toHaveAttribute("href", "https://invoice.stripe.test/in_1");

    await page.getByRole("button", { name: "Upgrade to Business" }).click();
    await expect(page.getByText(/Switched to the Business plan/)).toBeVisible();
    await expect(page.getByRole("group", { name: "Business plan" }).getByText("Current", { exact: true })).toBeVisible();

    await page.getByRole("group", { name: "Free plan" }).getByRole("button", { name: "Cancel subscription" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Nothing is deleted");
    await dialog.getByRole("button", { name: "Cancel subscription" }).click();
    const banner = page.getByRole("alert").filter({ hasText: "cancels on" });
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: "Resume subscription" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "cancels on" })).toHaveCount(0);

    await page.getByRole("button", { name: /Manage payment method & invoices/ }).click();
    await expect(page).toHaveURL(PORTAL_URL);
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `POST /workspaces/${WS_ID}/billing/checkout`,
      `POST /workspaces/${WS_ID}/billing/cancel`,
      `POST /workspaces/${WS_ID}/billing/resume`,
      `POST /workspaces/${WS_ID}/billing/portal`,
    ]);
  });

  test("read-only for people who can't manage billing", async ({ page }) => {
    await mockApi(page);
    await mockCommercialApi(page, { canManage: false });
    await page.goto(`/w/${WS_ID}/billing`);
    await expect(page.getByText("Only the workspace owner can change the plan")).toBeVisible();
    await expect(page.getByRole("button", { name: "Upgrade to Professional" })).toBeDisabled();
  });
});
