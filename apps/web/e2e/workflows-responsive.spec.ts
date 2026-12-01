import { expect, test, type Page } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockWorkflowsApi } from "./workflow-fixtures";

/* Runs in the 360px "mobile-360" project (file name matches /responsive\.spec\.ts/). */

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("workflows list fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  const mock = await mockWorkflowsApi(page);
  mock.state.created = true;
  mock.state.name = "A workflow with a fairly long name that should truncate";
  await page.goto(`/w/${WS_ID}/workflows`);
  await expect(page.getByRole("heading", { name: "Workflow Automation", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Start from a template" }).getByText("Weekly dev report")).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("workflow run page fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  const mock = await mockWorkflowsApi(page);
  mock.state.created = true;
  mock.state.name = "Weekly dev report";
  // Start a run through the API mock so the run exists.
  await page.goto(`/w/${WS_ID}/workflows`);
  await page.evaluate(async (ws) => {
    await fetch(`/api/v1/workspaces/${ws}/workflows/wf-1/runs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": "csrf-token" },
      body: "{}",
    });
  }, WS_ID);
  await page.goto(`/w/${WS_ID}/workflows/wf-1/runs/run-1`);
  await expect(page.getByRole("heading", { name: /Run/, level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Steps" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
