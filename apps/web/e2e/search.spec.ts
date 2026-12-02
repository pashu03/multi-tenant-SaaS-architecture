import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { HANDBOOK_ID, mockKnowledgeApi } from "./knowledge-fixtures";

test.describe("Universal Search", () => {
  test("grouped results link to the right places; the apps toggle searches Gmail and Drive", async ({ page }) => {
    await mockApi(page);
    const state = await mockKnowledgeApi(page);
    await page.goto(`/w/${WS_ID}/search`);
    await expect(page.getByRole("heading", { name: "Universal Search", level: 1 })).toBeVisible();
    // Recent searches before typing.
    const recent = page.getByRole("region", { name: "Recent searches" });
    await expect(recent.getByText("refund policy")).toBeVisible();

    await page.getByRole("searchbox", { name: "Search everything" }).fill("refund");
    const docs = page.getByRole("region", { name: "Documents" });
    await expect(docs.getByText("Employee handbook")).toBeVisible();
    await expect(docs.getByRole("link")).toHaveAttribute("href", `/w/${WS_ID}/knowledge?doc=${HANDBOOK_ID}`);
    // Server text is shown escaped, with the query highlighted.
    await expect(docs.getByText("<script>alert(1)</script>", { exact: false })).toBeVisible();
    await expect(docs.locator("mark", { hasText: "refund" })).toBeVisible();

    await expect(page.getByRole("region", { name: "Conversations" }).getByRole("link")).toHaveAttribute(
      "href",
      `/w/${WS_ID}/assistant?c=conv-1`,
    );
    await expect(page.getByRole("region", { name: "Agents" }).getByRole("link")).toHaveAttribute(
      "href",
      `/w/${WS_ID}/agents/agent-1`,
    );
    await expect(page.getByRole("region", { name: "Workflows" }).getByRole("link")).toHaveAttribute(
      "href",
      `/w/${WS_ID}/workflows/wf-1`,
    );
    await expect(page.getByRole("region", { name: "Tools" }).getByRole("link")).toHaveAttribute(
      "href",
      `/w/${WS_ID}/mcp-servers/0190e0e0-0000-7000-8000-0000000000aa`,
    );
    await expect(page).toHaveURL(/q=refund/);
    expect(state.searches.at(-1)?.get("apps")).toBeNull();

    await page.getByRole("switch", { name: "Search connected apps (Gmail, Drive)" }).click();
    const gmail = page.getByRole("region", { name: "Gmail results" });
    await expect(gmail.getByRole("link", { name: /Re: refund/ })).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/0/#all/abc",
    );
    const drive = page.getByRole("region", { name: "Google Drive results" });
    await expect(drive.getByText("isn't connected")).toBeVisible();
    await expect(drive.getByRole("link", { name: /Connect Google Drive/ })).toHaveAttribute(
      "href",
      `/w/${WS_ID}/applications`,
    );
    expect(state.searches.at(-1)?.get("apps")).toBe("true");

    // Type filters are sent as a comma-separated list.
    await page.getByRole("radio", { name: "Documents" }).or(page.getByRole("button", { name: "Documents" })).first().click();
    await expect.poll(() => state.searches.at(-1)?.get("types")).toBe("knowledge");
  });

  test("clearing recent searches", async ({ page }) => {
    await mockApi(page);
    await mockKnowledgeApi(page);
    await page.goto(`/w/${WS_ID}/search`);
    const recent = page.getByRole("region", { name: "Recent searches" });
    await expect(recent.getByText("refund policy")).toBeVisible();
    await recent.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByText("Search across your workspace")).toBeVisible();
  });

  test("command palette offers 'search everywhere' and live document hits", async ({ page }) => {
    await mockApi(page);
    await mockKnowledgeApi(page);
    await page.goto(`/w/${WS_ID}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const palette = page.getByRole("dialog");
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await palette.getByPlaceholder("Search pages, workspaces and actions…").fill("refund");
    await expect(palette.getByText("Employee handbook")).toBeVisible();
    await palette.getByText(/Search everywhere for/).click();
    await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}/search\\?q=refund`));
    await expect(page.getByRole("searchbox", { name: "Search everything" })).toHaveValue("refund");
  });
});
