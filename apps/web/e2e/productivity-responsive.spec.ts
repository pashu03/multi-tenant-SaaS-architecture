import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockProductivityApi, mondayUtc, plusDays } from "./productivity-fixtures";

/* Runs in the 360px "mobile-360" project (file name matches /responsive\.spec\.ts/). */

async function overflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test("tasks board and list fit a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockProductivityApi(page);
  await page.goto(`/w/${WS_ID}/tasks`);
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send the Q4 deck", exact: true })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await page.goto(`/w/${WS_ID}/tasks?view=list`);
  await expect(page.getByRole("list", { name: "Tasks" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("calendar month and week views fit a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockProductivityApi(page);
  await page.goto(`/w/${WS_ID}/calendar?view=month&date=${plusDays(mondayUtc(), 2)}`);
  await expect(page.getByRole("region", { name: "Month" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Team offsite, all day/ })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
  await page.goto(`/w/${WS_ID}/calendar?view=week`);
  await expect(page.getByRole("region", { name: "Timed events" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});

test("notification inbox fits a 360px screen", async ({ page }) => {
  await mockApi(page);
  await mockProductivityApi(page);
  await page.goto(`/w/${WS_ID}`);
  await page.getByRole("button", { name: /Notifications, 2 unread/ }).click();
  await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(1);
});
