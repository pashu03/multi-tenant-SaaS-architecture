import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockMarketplaceApi } from "./marketplace-fixtures";

/* Runs in the 360px "mobile-360" project (file name matches /responsive\.spec\.ts/). */

test("marketplace fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockMarketplaceApi(page);
  await page.goto(`/w/${WS_ID}/mcp-marketplace`);
  await expect(page.getByRole("heading", { name: "MCP Marketplace", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "DeepWiki" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
