import { expect, test } from "@playwright/test";
import { mockApi, SERVER_ID, WS_ID } from "./fixtures";

async function expectNoHorizontalScroll(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test("landing has no horizontal scroll on mobile", async ({ page }) => {
  await page.goto("/");
  await expectNoHorizontalScroll(page);
});

test("app shell uses a drawer for navigation on mobile", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${WS_ID}`);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("link", { name: "Custom MCP Servers" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});

test("MCP server detail fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/w/${WS_ID}/mcp-servers/${SERVER_ID}`);
  await expect(page.getByRole("heading", { name: "Test Tools" })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
