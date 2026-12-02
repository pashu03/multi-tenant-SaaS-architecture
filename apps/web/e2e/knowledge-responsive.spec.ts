import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockKnowledgeApi } from "./knowledge-fixtures";

/* Runs in the 360px "mobile-360" project (file name matches /responsive\.spec\.ts/). */

async function overflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("knowledge base fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockKnowledgeApi(page);
  await page.goto(`/w/${WS_ID}/knowledge`);
  await expect(page.getByRole("heading", { name: "Knowledge Base", level: 1 })).toBeVisible();
  await expect(page.getByText("Employee handbook")).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("universal search fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockKnowledgeApi(page);
  await page.goto(`/w/${WS_ID}/search?q=refund&apps=true`);
  await expect(page.getByRole("heading", { name: "Universal Search", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Gmail results" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});
