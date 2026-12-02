import { expect, test } from "@playwright/test";
import { mockApi, SERVER_ID, workspace, WS_ID } from "./fixtures";

test.describe("workspace app (mocked API contract)", () => {
  test("overview shows live widgets and honest phase placeholders", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => msg.type() === "error" && consoleErrors.push(msg.text()));
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    await mockApi(page);
    await page.goto(`/w/${WS_ID}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Test");
    await expect(page.getByRole("region", { name: "Pending approvals" })).toContainText("1");
    // App widgets link to real connections instead of showing sample data.
    await expect(page.getByRole("region", { name: "Important email" })).toContainText("Not connected");
    await expect(page.getByText("Connect your apps")).toBeVisible();
    // Every module now ships a real page: nothing in the nav is labelled "Soon".
    const nav = page.getByRole("navigation", { name: "Workspace" });
    await expect(nav.getByRole("link", { name: /Analytics/ })).not.toContainText("Soon");
    await expect(nav.getByRole("link", { name: /Tasks/ })).not.toContainText("Soon");
    await expect(nav.getByRole("link", { name: /Calendar/ })).not.toContainText("Soon");
    await expect(page.getByRole("link", { name: /Universal Search/ })).not.toContainText("Soon");
    await expect(page.getByRole("link", { name: /Workflow Automation/ })).not.toContainText("Soon");
    await expect(page.getByRole("link", { name: /AI Assistant/ })).not.toContainText("Soon");
    expect(consoleErrors, consoleErrors.join(" | ")).toEqual([]);
  });

  test("/app redirects into the workspace", async ({ page }) => {
    await mockApi(page);
    await page.goto("/app");
    await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}$`));
  });

  test("tools: changed tools are locked, untrusted output is escaped, approval flow works", async ({ page }) => {
    const calls = await mockApi(page);
    page.on("dialog", () => {
      throw new Error("Tool output executed script");
    });
    await page.goto(`/w/${WS_ID}/mcp-servers/${SERVER_ID}`);
    await expect(page.getByRole("heading", { name: "Test Tools" })).toBeVisible();

    // The changed tool can't be enabled until reviewed.
    await expect(page.getByRole("switch", { name: "Enable test_tools__search" })).toBeDisabled();
    await page.getByRole("button", { name: "Review change" }).click();
    await expect(page.getByRole("dialog")).toContainText("Definition changed");
    await page.keyboard.press("Escape");

    // Run the approval-gated tool.
    await page.getByRole("button", { name: "Inspect test_tools__create_issue" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("<script>alert(1)</script>"); // rendered as text, not markup
    await sheet.getByRole("tab", { name: "Run test" }).click();
    await sheet.getByRole("button", { name: "Run tool" }).click();
    await expect(sheet.getByText("Required", { exact: true })).toBeVisible();
    await sheet.getByLabel(/^title/).fill("Bug");
    await sheet.getByRole("button", { name: "Run tool" }).click();
    await expect(sheet.getByText("Awaiting approval")).toBeVisible();
    await sheet.getByRole("button", { name: "Approve & run" }).click();
    await expect(sheet.getByText("Untrusted tool output")).toBeVisible();
    await expect(sheet.getByText("<img src=x onerror=alert(1)> created #42")).toBeVisible();

    const execute = calls.find((c) => c.path.endsWith("/mcp/tools/tool-1/execute"));
    expect(execute?.body).toEqual({ arguments: { title: "Bug" } });
    expect(calls.some((c) => c.path.endsWith("/executions/exec-1/approve"))).toBe(true);
  });

  test("add-server button respects the plan limit", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/w/${WS_ID}/mcp-servers`);
    await expect(page.getByText("Test Tools")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add MCP server" }).first()).toBeDisabled();
  });

  test("register-server dialog validates input and maps server errors inline", async ({ page }) => {
    await mockApi(page);
    await page.route(`**/api/v1/workspaces/${WS_ID}`, (route) =>
      route.fulfill({ contentType: "application/json", body: JSON.stringify({ ...workspace, limits: { ...workspace.limits, mcp_servers: 5 } }) }),
    );
    await page.route(`**/api/v1/workspaces/${WS_ID}/mcp/servers`, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 422,
            contentType: "application/problem+json",
            body: JSON.stringify({ status: 422, code: "url_not_allowed", detail: "Host resolves to a private address" }),
          })
        : route.fallback(),
    );
    await page.goto(`/w/${WS_ID}/mcp-servers`);
    await page.getByRole("button", { name: "Add MCP server" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Internal");
    await dialog.getByLabel("Server URL").fill("ftp://example.com");
    await dialog.getByRole("button", { name: "Add header" }).click();
    await dialog.getByLabel("Header 1 name").fill("Host");
    await dialog.getByRole("button", { name: "Register server" }).click();
    await expect(dialog.getByText("Use an https:// URL")).toBeVisible();
    await expect(dialog.getByText("This header can't be set on MCP requests")).toBeVisible();

    await dialog.getByLabel("Server URL").fill("https://10.0.0.5/mcp");
    await dialog.getByLabel("Header 1 name").fill("X-Team");
    await dialog.getByRole("button", { name: "Register server" }).click();
    await expect(dialog.getByText(/This URL isn't allowed/)).toBeVisible();
  });

  test("unknown module segments are a 404, not a fake page", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/w/${WS_ID}/not-a-module`);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});
