import { expect, test } from "@playwright/test";
import { mockCommercialApi } from "./commercial-fixtures";
import { mockApi, WS_ID } from "./fixtures";

test.describe("Analytics", () => {
  test("shows totals, daily charts and top lists; the period switch refetches", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockCommercialApi(page);
    await page.goto(`/w/${WS_ID}`);
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: /Analytics/ }).click();

    await expect(page.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
    const totals = page.getByRole("list", { name: "Totals" });
    await expect(totals).toContainText("AI requests");
    await expect(totals).toContainText("succeeded");
    await expect(page.getByRole("img", { name: /^AI requests: .* over 30 days/ })).toBeVisible();
    await expect(page.getByRole("img", { name: /^Tool executions: .* failed over 30 days/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Top tools" })).toContainText("search_issues");
    await expect(page.getByRole("region", { name: "Top workflows" })).toContainText("Daily digest");
    await expect(page.getByRole("list", { name: "Tool executions by source" })).toContainText("AI assistant");
    await expect(page.getByRole("region", { name: "Members" })).toContainText("Test User");

    await page.getByRole("radio", { name: "Last 7 days" }).click();
    await expect(page).toHaveURL(/days=7/);
    await expect(page.getByRole("img", { name: /over 7 days/ }).first()).toBeVisible();
    expect(state.analyticsQueries).toEqual(["30", "7"]);
    expect(errors).toEqual([]);
  });

  test("empty period shows an honest empty state", async ({ page }) => {
    await mockApi(page);
    await mockCommercialApi(page, { analyticsEmpty: true });
    await page.goto(`/w/${WS_ID}/analytics?days=90`);
    await expect(page.getByText("No activity in the last 90 days")).toBeVisible();
  });
});
