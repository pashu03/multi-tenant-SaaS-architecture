import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockProductivityApi, mondayUtc, plusDays } from "./productivity-fixtures";

const PAGE = `/w/${WS_ID}/calendar`;

test.describe("Calendar", () => {
  test("week view: both sources, conflicts and Google status", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();

    // The week is fetched in the user's time zone (UTC here): Monday 00:00 → next Monday 00:00.
    const monday = mondayUtc();
    await expect.poll(() => state.eventQueries.at(-1)?.get("start")).toBe(`${monday}T00:00:00.000Z`);
    expect(state.eventQueries.at(-1)?.get("end")).toBe(`${plusDays(monday, 7)}T00:00:00.000Z`);
    expect(state.eventQueries.at(-1)?.get("sources")).toBe("omnidesk,google");

    const design = page.getByRole("button", { name: /^Design review, .*OmniDesk, overlaps 1 other event/ });
    const call = page.getByRole("button", { name: /^Customer call, .*Google Calendar, overlaps 1 other event/ });
    await expect(design).toBeVisible();
    await expect(call).toBeVisible();
    await expect(design).toHaveAttribute("data-source", "omnidesk");
    await expect(call).toHaveAttribute("data-source", "google");
    await expect(page.getByRole("button", { name: /^Team offsite, all day/ })).toBeVisible();
    await expect(page.getByText("2 events overlap")).toBeVisible();
    await expect(page.getByText("Google Calendar connected")).toBeVisible();

    // Google events are read-only here and link out.
    await call.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Google Calendar · read-only here")).toBeVisible();
    await expect(dialog.getByText("Overlaps another event")).toBeVisible();
    await expect(dialog.getByRole("link", { name: /Open in Google Calendar/ })).toHaveAttribute(
      "href",
      /calendar\.google\.com/,
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Navigating moves the range.
    await page.getByRole("button", { name: "Next week" }).click();
    await expect.poll(() => state.eventQueries.at(-1)?.get("start")).toBe(`${plusDays(monday, 7)}T00:00:00.000Z`);
    expect(errors).toEqual([]);
  });

  test("Google not connected links to Applications", async ({ page }) => {
    await mockApi(page);
    await mockProductivityApi(page, { googleStatus: "not_connected" });
    await page.goto(PAGE);
    await expect(page.getByRole("link", { name: /Google Calendar not connected/ })).toHaveAttribute(
      "href",
      new RegExp(`/w/${WS_ID}/applications`),
    );
    await expect(page.getByRole("button", { name: /^Customer call/ })).toHaveCount(0);
  });

  test("find a free slot pre-fills a new event", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Find a free slot" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Duration").click();
    await page.getByRole("option", { name: "30 minutes" }).click();
    await dialog.getByRole("button", { name: "Find slots" }).click();
    const slots = dialog.getByRole("group", { name: "Free slots" });
    await slots.getByRole("button", { name: /^2:00\s?PM – 2:30\s?PM$/ }).click();

    const form = page.getByRole("dialog");
    await expect(form.getByRole("heading", { name: "New event" })).toBeVisible();
    const tuesday = plusDays(mondayUtc(), 8);
    await expect(form.getByLabel("Start date")).toHaveValue(tuesday);
    await expect(form.getByLabel("Start time")).toHaveValue("14:00");
    await expect(form.getByLabel("End time")).toHaveValue("14:30");
    await form.getByLabel("Title").fill("Pricing sync");
    await form.getByRole("button", { name: "Create event" }).click();
    await expect(form).toBeHidden();

    const availability = state.calls.find((c) => c.path === "/calendar/availability");
    expect(availability?.body).toMatchObject({
      duration_minutes: 30,
      working_hours: { start: "09:00", end: "18:00" },
      weekdays: [0, 1, 2, 3, 4],
    });
    const created = state.calls.find((c) => c.method === "POST" && c.path === "/calendar/events");
    expect(created?.body).toMatchObject({
      title: "Pricing sync",
      start: `${tuesday}T14:00:00.000Z`,
      end: `${tuesday}T14:30:00.000Z`,
      all_day: false,
      target: "omnidesk",
    });
  });

  test("adding to Google Calendar waits for approval", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "New event" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Title").fill("Board meeting");
    await dialog.getByText("Google Calendar", { exact: true }).click();
    await dialog.getByRole("button", { name: "Create event" }).click();
    await expect(dialog.getByText("Waiting for your approval")).toBeVisible();
    await dialog.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText("Event added to Google Calendar")).toBeVisible();
    await expect(dialog).toBeHidden();
    const post = state.calls.find((c) => c.method === "POST" && c.path === "/calendar/events");
    expect(post?.body).toMatchObject({ title: "Board meeting", target: "google" });
    expect(state.calls.map((c) => c.path)).toContain("/mcp/executions/exec-gcal/approve");
  });

  test("month view and editing an OmniDesk event", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(`${PAGE}?view=month&date=${plusDays(mondayUtc(), 2)}`);
    await expect(page.getByRole("region", { name: "Month" })).toBeVisible();
    await page.getByRole("button", { name: /^Team offsite, all day/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Edit event" })).toBeVisible();
    await expect(dialog.getByRole("switch", { name: "All day" })).toBeChecked();
    await dialog.getByLabel("Location").fill("Lisbon");
    await dialog.getByRole("button", { name: "Save event" }).click();
    await expect(dialog).toBeHidden();
    expect(state.calls.find((c) => c.method === "PATCH")).toMatchObject({
      path: "/calendar/events/e-offsite",
      body: { location: "Lisbon", all_day: true },
    });
  });
});
