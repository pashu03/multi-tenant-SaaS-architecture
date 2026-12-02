import { expect, test } from "@playwright/test";
import { mockCommercialApi, OTHER_USER, OTHER_WS } from "./commercial-fixtures";
import { mockApi, user, WS_ID } from "./fixtures";

test.describe("Super Admin panel", () => {
  test("non-administrators see a 403-style message and no menu entry", async ({ page }) => {
    await mockApi(page);
    await mockCommercialApi(page, { platformAdmin: false });
    await page.goto(`/w/${WS_ID}`);
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Admin panel" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.goto("/admin");
    await expect(page.getByText("Platform administrators only")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Overview" })).toHaveCount(0);
  });

  test("overview, workspace detail, plan assignment and support access", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockCommercialApi(page, { platformAdmin: true });
    await page.goto(`/w/${WS_ID}`);
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Admin panel" }).click();
    await expect(page).toHaveURL(/\/admin$/);

    const figures = page.getByRole("list", { name: "Key figures" });
    await expect(figures).toContainText("$106");
    await expect(figures).toContainText("42");
    await expect(page.getByRole("img", { name: /sign-ups in the last 30 days/ })).toBeVisible();
    await expect(page.getByRole("list", { name: "Plan distribution" })).toContainText("3 paying");
    await expect(page.getByRole("region", { name: "Health, last 24 hours" })).toContainText("12 (12.0%)");
    await expect(page.getByRole("list", { name: "System configuration" })).toContainText("Email: mock");
    await expect(page.getByRole("link", { name: "Marketplace listings" })).toHaveAttribute(
      "href",
      `/w/${WS_ID}/mcp-marketplace?tab=manage`,
    );

    await page.getByRole("tab", { name: "Workspaces" }).click();
    await page.getByPlaceholder("Search by name, slug or owner email").fill("corp");
    await page.getByRole("button", { name: /Corp Team/ }).click();
    const sheet = page.getByRole("dialog", { name: "Corp Team" });
    await expect(sheet).toContainText("Knowledge documents");
    await expect(sheet).toContainText("120");

    await sheet.getByRole("button", { name: "Assign plan" }).click();
    const assign = page.getByRole("dialog", { name: "Assign a plan" });
    await assign.getByRole("combobox", { name: "Plan" }).click();
    await page.getByRole("option", { name: "Enterprise" }).click();
    await expect(assign.getByRole("button", { name: "Assign plan" })).toBeDisabled(); // reason still empty
    await assign.getByLabel("Reason").fill("Signed enterprise contract #42");
    await assign.getByRole("button", { name: "Assign plan" }).click();
    await expect(page.getByText("Corp Team is now on the Enterprise plan.")).toBeVisible();

    await sheet.getByRole("button", { name: "Request support access" }).click();
    const request = page.getByRole("dialog", { name: "Request support access" });
    await request.getByLabel("Reason").fill("too short");
    await expect(request.getByRole("button", { name: "Send request" })).toBeDisabled();
    await request.getByLabel("Reason").fill("Customer reported failing tool calls (ticket 1234)");
    await request.getByLabel("Duration (hours)").fill("2");
    await request.getByRole("button", { name: "Send request" }).click();
    await expect(sheet.getByText("Waiting for a workspace owner to approve your request")).toBeVisible();
    expect(state.calls).toContainEqual({
      method: "POST",
      path: `/admin/workspaces/${OTHER_WS}/support-access`,
      body: { reason: "Customer reported failing tool calls (ticket 1234)", hours: 2 },
    });

    // The owner approves (server side): diagnostics become available.
    state.adminDetail = {
      ...state.adminDetail,
      support_grants: state.adminDetail.support_grants.map((g) => ({
        ...g,
        status: "approved",
        active: true,
        expires_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
      })),
    };
    state.diagnosticsActive = true;
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Corp Team/ }).click();
    await page.getByRole("dialog", { name: "Corp Team" }).getByRole("button", { name: "View diagnostics" }).click();
    const diagnostics = page.getByRole("region", { name: "Diagnostics" });
    await expect(diagnostics).toContainText("Tools · fails");
    await expect(diagnostics).toContainText("connection_failed: refused");
    expect(errors).toEqual([]);
  });

  test("users: suspend needs a reason; you can't suspend yourself", async ({ page }) => {
    await mockApi(page);
    const state = await mockCommercialApi(page, { platformAdmin: true });
    await page.goto("/admin?tab=users");
    await expect(page.getByRole("button", { name: `Suspend ${user.email}` })).toBeDisabled();
    await page.getByRole("button", { name: "Suspend ana@corp.example" }).click();
    const dialog = page.getByRole("dialog", { name: "Suspend ana@corp.example?" });
    await expect(dialog.getByRole("button", { name: "Suspend account" })).toBeDisabled();
    await dialog.getByLabel("Reason").fill("Abuse report #7");
    await dialog.getByRole("button", { name: "Suspend account" }).click();
    await expect(page.getByText("ana@corp.example is suspended.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reactivate ana@corp.example" })).toBeVisible();
    expect(state.calls).toContainEqual({ method: "POST", path: `/admin/users/${OTHER_USER}/suspend`, body: { reason: "Abuse report #7" } });

    await page.getByRole("tab", { name: "Audit log" }).click();
    await expect(page.getByRole("list", { name: "Administrator audit log" })).toContainText("Suspended an account");
    await page.getByRole("tab", { name: "Support access" }).click();
    await expect(page.getByRole("list", { name: "Your support-access requests" })).toContainText("Corp Team");
  });
});
