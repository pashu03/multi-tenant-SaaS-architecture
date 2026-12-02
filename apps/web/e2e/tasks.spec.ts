import { expect, test, type Page } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockProductivityApi, TEAMMATE } from "./productivity-fixtures";

const PAGE = `/w/${WS_ID}/tasks`;

async function pickOption(page: Page, label: string, option: string) {
  await page.getByRole("dialog").getByLabel(label, { exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test.describe("Tasks", () => {
  test("board shows columns, priorities, overdue tasks and source links", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    await mockProductivityApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
    const todo = page.getByRole("region", { name: "To do" });
    await expect(todo.getByRole("button", { name: "Send the Q4 deck", exact: true })).toBeVisible();
    await expect(todo.getByText(/^Overdue · /)).toBeVisible();
    await expect(todo.getByText("Urgent")).toBeVisible();
    const progress = page.getByRole("region", { name: "In progress" });
    await expect(progress.getByRole("link", { name: /acme\/app#42/ })).toHaveAttribute(
      "href",
      "https://github.com/acme/app/issues/42",
    );
    await expect(page.getByRole("region", { name: "Blocked" }).getByText("Drop tasks here")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("create a task with assignee, priority and due date", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(dialog.getByText("Give the task a title.")).toBeVisible();

    await dialog.getByLabel("Title").fill("Prepare board pack");
    await pickOption(page, "Priority", "High");
    await pickOption(page, "Assignee", TEAMMATE.full_name);
    await dialog.getByLabel("Due date").fill("2030-03-14");
    await dialog.getByLabel("Due time").fill("15:30");
    await pickOption(page, "Reminder", "1 hour before");
    await dialog.getByText("Workspace", { exact: true }).click();
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(dialog).toBeHidden();

    const post = state.calls.find((c) => c.method === "POST" && c.path === "/tasks");
    expect(post?.body).toMatchObject({
      title: "Prepare board pack",
      priority: "high",
      status: "todo",
      assignee_id: TEAMMATE.id,
      due_at: "2030-03-14T15:30:00.000Z",
      remind_at: "2030-03-14T14:30:00.000Z",
      visibility: "workspace",
      source: { type: "manual" },
    });
    await expect(page.getByRole("region", { name: "To do" }).getByRole("button", { name: "Prepare board pack", exact: true })).toBeVisible();
  });

  test("drag a card to another column (mouse) and reorder with the keyboard", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    const handle = page.getByRole("button", { name: "Move Review pricing page" });
    const blocked = page.getByRole("region", { name: "Blocked" });
    await expect(handle).toBeVisible();

    const from = (await handle.boundingBox())!;
    const to = (await blocked.getByText("Drop tasks here").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 20, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.move(to.x + to.width / 2 + 2, to.y + to.height / 2 + 2, { steps: 2 });
    await page.mouse.up();

    await expect(blocked.getByRole("button", { name: "Review pricing page", exact: true })).toBeVisible();
    await expect.poll(() => state.calls.find((c) => c.path === "/tasks/reorder")?.body).toEqual({
      moves: [{ id: "t-review", status: "blocked", position: 1024 }],
    });

    // Keyboard: pick up "Send the Q4 deck" and move it one column to the right.
    state.calls.length = 0;
    const keyHandle = page.getByRole("button", { name: "Move Send the Q4 deck" });
    const live = page.getByRole("status").filter({ hasText: /Send the Q4 deck/ });
    await keyHandle.focus();
    await page.keyboard.press("Space");
    await expect(live).toHaveText(/Picked up Send the Q4 deck.|Send the Q4 deck is over To do./);
    await page.keyboard.press("ArrowRight");
    await expect(live).toHaveText("Send the Q4 deck is over In progress.");
    await page.keyboard.press("Space");
    await expect(page.getByRole("region", { name: "In progress" }).getByRole("button", { name: "Send the Q4 deck", exact: true })).toBeVisible();
    await expect.poll(() => state.calls.find((c) => c.path === "/tasks/reorder")?.body).toMatchObject({
      moves: [{ id: "t-deck", status: "in_progress" }],
    });
  });

  test("suggest tasks from pasted text and add the selected ones", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Suggest from text" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Text").fill("Notes: Sam drafts the launch email; someone updates the FAQ.");
    await dialog.getByRole("button", { name: "Suggest tasks" }).click();
    const list = dialog.getByRole("list", { name: "Suggested tasks" });
    await expect(list.getByText("Draft the launch email")).toBeVisible();
    await list.getByRole("checkbox").nth(1).click();
    await dialog.getByRole("button", { name: "Add 1 selected" }).click();
    await expect(dialog).toBeHidden();
    const posts = state.calls.filter((c) => c.method === "POST" && c.path === "/tasks");
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({
      title: "Draft the launch email",
      priority: "high",
      source: { type: "ai" },
    });
    await expect(page.getByRole("button", { name: "Draft the launch email", exact: true })).toBeVisible();
  });

  test("suggestions explain a missing AI provider", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    state.assistantMissing = true;
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Suggest from text" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Text").fill("Call the bank tomorrow.");
    await dialog.getByRole("button", { name: "Suggest tasks" }).click();
    await expect(dialog.getByText(/No AI provider is configured/)).toBeVisible();
  });

  test("?task= opens a task; list view marks tasks done; filters reach the API", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(`${PAGE}?task=t-bug`);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Edit task" })).toBeVisible();
    await expect(dialog.getByLabel("Title")).toHaveValue("Fix login redirect");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).not.toHaveURL(/task=/);

    await page.getByRole("radio", { name: "List view" }).click();
    await expect(page).toHaveURL(/view=list/);
    const list = page.getByRole("list", { name: "Tasks" });
    await list.getByRole("checkbox", { name: "Mark Review pricing page done" }).click();
    await expect.poll(() => state.calls.find((c) => c.method === "PATCH")).toEqual({
      method: "PATCH",
      path: "/tasks/t-review",
      body: { status: "done" },
    });

    await page.getByRole("combobox", { name: "Filter by due date" }).click();
    await page.getByRole("option", { name: "Overdue" }).click();
    await expect(list.getByRole("button", { name: "Send the Q4 deck", exact: true })).toBeVisible();
    await expect(list.getByRole("button", { name: "Fix login redirect", exact: true })).toHaveCount(0);
  });
});
