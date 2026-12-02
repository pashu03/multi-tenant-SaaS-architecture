import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockProductivityApi } from "./productivity-fixtures";

test.describe("Notifications", () => {
  test("bell shows the unread badge; opening one marks it read and follows its link", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(`/w/${WS_ID}`);

    const bell = page.getByRole("button", { name: "Notifications, 2 unread" });
    await expect(bell).toBeVisible();
    await expect(page.getByTestId("notification-badge")).toHaveText("2");

    await bell.click();
    const inbox = page.getByRole("list", { name: "Notifications" });
    await expect(inbox.getByRole("button", { name: "Unread: Approve: create GitHub issue" })).toBeVisible();
    await expect(inbox.getByRole("button", { name: "Workflow “Daily digest” failed", exact: true })).toBeVisible();

    await inbox.getByRole("button", { name: "Unread: Reminder: Send the Q4 deck" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}/tasks\\?task=t-deck`));
    expect(state.calls).toContainEqual({ method: "POST", path: "/notifications/n2/read", body: null });
    // The task the notification points at opens.
    await expect(page.getByRole("dialog").getByLabel("Title")).toHaveValue("Send the Q4 deck");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("notification-badge")).toHaveText("1");
    expect(errors).toEqual([]);
  });

  test("mark all read, unread-only filter and delete", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(`/w/${WS_ID}`);
    await page.getByRole("button", { name: /Notifications, 2 unread/ }).click();
    const popover = page.getByRole("dialog", { name: "Notifications" });

    await popover.getByRole("switch", { name: "Unread only" }).click();
    await expect(popover.getByRole("button", { name: /Daily digest/ })).toHaveCount(0);
    await popover.getByRole("button", { name: "Mark all read" }).click();
    await expect(popover.getByText("No unread notifications")).toBeVisible();
    await expect(page.getByTestId("notification-badge")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();

    await popover.getByRole("switch", { name: "Unread only" }).click();
    await popover.getByRole("button", { name: "Delete notification: Workflow “Daily digest” failed" }).click();
    await expect(popover.getByRole("button", { name: /Daily digest/ })).toHaveCount(0);
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /notifications/read-all",
      "DELETE /notifications/n3",
    ]);
  });

  test("preferences: per-kind in-app and email switches", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(`/w/${WS_ID}/settings?tab=notifications`);
    const email = page.getByRole("switch", { name: "Workflow waiting: email" });
    await expect(email).not.toBeChecked();
    await expect(page.getByRole("switch", { name: "Approval requests: email" })).toBeChecked();
    await email.click();
    await expect(email).toBeChecked();
    expect(state.calls).toContainEqual({
      method: "PATCH",
      path: "/notifications/preferences",
      body: { workflow_waiting: { in_app: true, email: true } },
    });
  });

  test("Activity & Notifications has an inbox view", async ({ page }) => {
    await mockApi(page);
    await mockProductivityApi(page);
    await page.goto(`/w/${WS_ID}/activity?view=inbox`);
    await expect(page.getByRole("heading", { name: "Activity & Notifications", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Inbox" })).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("list", { name: "Notifications" }).getByRole("button", { name: "Unread: Approve: create GitHub issue" }),
    ).toBeVisible();
  });

  test("command palette opens the inbox", async ({ page }) => {
    await mockApi(page);
    await mockProductivityApi(page);
    await page.goto(`/w/${WS_ID}`);
    await expect(page.getByTestId("notification-badge")).toHaveText("2");
    const palette = page.getByRole("dialog");
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(palette).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await palette.getByPlaceholder("Search pages, workspaces and actions…").fill("notifications");
    await palette.getByRole("option", { name: "Notifications", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
  });
});
