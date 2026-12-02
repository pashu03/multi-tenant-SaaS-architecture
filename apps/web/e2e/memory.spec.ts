import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockProductivityApi } from "./productivity-fixtures";

const PAGE = `/w/${WS_ID}/settings?tab=memory`;

test.describe("AI memory", () => {
  test("lists memories by kind, adds one and refuses secrets", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await expect(page.getByText(/shared with the AI assistant and\s+agents in/)).toBeVisible();
    await expect(page.getByRole("list", { name: "Preferences" }).getByText("Prefers short, bullet-point answers.")).toBeVisible();
    const projects = page.getByRole("list", { name: "Projects" });
    await expect(projects.getByText("Leads the Q4 pricing launch.")).toBeVisible();
    await expect(projects.getByText("Suggested")).toBeVisible();

    const content = page.getByLabel("What should the assistant remember?");
    await content.fill("My GitHub token: ghp_abcdefghijklmnopqrstuvwxyz");
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByText("Memories can't contain passwords, keys or other secrets.")).toBeVisible();
    expect(state.memories).toHaveLength(2);

    await content.fill("I run the Monday stand-up.");
    await page.getByLabel("Kind").click();
    await page.getByRole("option", { name: "Responsibilities" }).click();
    await page.getByRole("button", { name: "Add memory" }).click();
    await expect(page.getByRole("list", { name: "Responsibilities" }).getByText("I run the Monday stand-up.")).toBeVisible();
    expect(state.calls.filter((c) => c.method === "POST").at(-1)?.body).toEqual({
      kind: "responsibility",
      content: "I run the Monday stand-up.",
      source: "manual",
    });
    expect(errors).toEqual([]);
  });

  test("edit, disable, switch off and delete all", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Edit memory: Prefers short, bullet-point answers." }).click();
    await page.getByLabel("Edit memory", { exact: true }).fill("Prefers answers in British English.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Prefers answers in British English.")).toBeVisible();

    await page.getByRole("switch", { name: "Use memory: Leads the Q4 pricing launch." }).click();
    await expect.poll(() => state.memories.find((m) => m.id === "m2")?.enabled).toBe(false);

    await page.getByRole("switch", { name: "Use memory in this workspace" }).click();
    await expect(page.getByText(/Memory is off/)).toBeVisible();
    expect(state.calls).toContainEqual({ method: "PATCH", path: "/memories/settings", body: { enabled: false } });

    await page.getByRole("button", { name: "Delete all" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete all" }).click();
    await expect(page.getByText("Nothing remembered yet")).toBeVisible();
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toContain("DELETE /memories");
  });

  test("suggest memories from an assistant conversation", async ({ page }) => {
    await mockApi(page);
    const state = await mockProductivityApi(page);
    await page.goto(PAGE);
    await page.getByRole("combobox", { name: "Conversation" }).click();
    await page.getByRole("option", { name: "Planning the pricing launch" }).click();
    await page.getByRole("button", { name: "Suggest memories" }).click();
    const list = page.getByRole("list", { name: "Suggested memories" });
    await expect(list.getByText("Owns the pricing launch on 15 January.")).toBeVisible();
    await list.getByRole("checkbox").nth(1).click();
    await page.getByRole("button", { name: "Add 1 selected" }).click();
    await expect(page.getByRole("list", { name: "Projects" }).getByText("Owns the pricing launch on 15 January.")).toBeVisible();
    expect(state.calls.find((c) => c.path === "/memories/suggest")?.body).toEqual({ conversation_id: "conv-1" });
    expect(state.calls.filter((c) => c.method === "POST" && c.path === "/memories").map((c) => c.body)).toEqual([
      { kind: "project", content: "Owns the pricing launch on 15 January.", source: "suggested" },
    ]);
  });
});
