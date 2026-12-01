import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockWorkflowsApi } from "./workflow-fixtures";

/* Workflow Automation UI against a mocked API contract (docs/WORKFLOWS.md). */

test("create from a template, edit, save, test-run with live progress, approve and cancel", async ({ page }) => {
  await mockApi(page);
  const mock = await mockWorkflowsApi(page);

  // List: empty state, nav entry available because the workflows API answers.
  await page.goto(`/w/${WS_ID}/workflows`);
  await expect(page.getByRole("heading", { name: "Workflow Automation", level: 1 })).toBeVisible();
  await expect(page.getByText("No workflows yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Workflow Automation" }).first()).toBeVisible();

  // Template gallery → create.
  await page.getByRole("region", { name: "Start from a template" }).getByRole("button", { name: /Weekly dev report/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Name")).toHaveValue("Weekly dev report");
  await dialog.getByRole("button", { name: "Create workflow" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}/workflows/wf-1$`));
  expect(mock.calls.find((c) => c.method === "POST" && c.path.endsWith("/workflows"))?.body).toMatchObject({
    name: "Weekly dev report",
    template_key: "dev_report",
  });

  // Editor: template nodes on the canvas.
  const canvas = page.getByTestId("workflow-canvas");
  await expect(canvas.getByText("Open pull requests")).toBeVisible();
  await expect(canvas.getByText("GitHub · List pull requests")).toBeVisible();

  // Configure the action node: argument fields come from the tool's input schema.
  await canvas.getByText("Open pull requests").click();
  const panel = page.getByRole("complementary", { name: "Workflow side panel" });
  await expect(panel.getByLabel(/^repo/)).toHaveValue("acme/web");
  await panel.getByLabel(/^repo/).fill("acme/api");

  // Select the AI step, then add an Approval step from the palette: it is chained after the selection.
  await canvas.getByText("Summarise", { exact: true }).click();
  await page.getByRole("navigation", { name: "Add a step" }).getByRole("button", { name: "Approval" }).click();
  await expect(panel.getByText("id: approval_1")).toBeVisible();
  await panel.getByLabel("Message to show when asking", { exact: true }).fill("Send the report?");
  await expect(panel.getByRole("region", { name: "Next steps" })).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();

  // Save → PATCH with the new node and edge.
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved · version 2")).toBeVisible();
  const saved = mock.calls.filter((c) => c.method === "PATCH").at(-1)?.body as {
    graph: { nodes: { id: string; config: Record<string, unknown> }[]; edges: { source: string; target: string }[] };
  };
  expect(saved.graph.nodes.find((n) => n.id === "approval_1")?.config).toMatchObject({ message: "Send the report?" });
  expect(saved.graph.nodes.find((n) => n.id === "prs")?.config).toMatchObject({ arguments: { repo: "acme/api" } });
  expect(saved.graph.edges).toContainEqual(expect.objectContaining({ source: "summary", target: "approval_1" }));
  await expect(page.getByText("v2", { exact: true })).toBeVisible();

  // Test run → live progress in the Runs tab → approve the waiting approval step.
  await page.getByRole("button", { name: "Test run" }).click();
  await page.getByRole("dialog", { name: "Test run" }).getByRole("button", { name: "Run now" }).click();
  const selected = panel.getByRole("region", { name: "Selected run" });
  await expect(selected.getByText("Waiting", { exact: true }).first()).toBeVisible({ timeout: 10_000 });
  await expect(selected.getByText("Send the report?")).toBeVisible();
  await selected.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(selected.getByText("Succeeded", { exact: true }).first()).toBeVisible();
  expect(mock.calls.some((c) => c.path.endsWith("/workflow-runs/run-1/steps/run-1-s3/approve"))).toBeTruthy();

  // A second run, opened on its own page, then cancelled.
  await page.getByRole("button", { name: "Test run" }).click();
  await page.getByRole("dialog", { name: "Test run" }).getByRole("button", { name: "Run now" }).click();
  await expect(selected.getByRole("link", { name: /Open run/ })).toBeVisible();
  await selected.getByRole("link", { name: /Open run/ }).click();
  await expect(page).toHaveURL(new RegExp(`/workflows/wf-1/runs/run-2$`));
  await expect(page.getByRole("heading", { name: /Run/, level: 1 })).toBeVisible();
  // Untrusted tool output is rendered as text, never as markup.
  const actionStep = page.getByRole("listitem", { name: /^Step Open pull requests/ });
  await actionStep.getByText("Input and output").click();
  await expect(actionStep.getByText("Output · untrusted, from an external service")).toBeVisible();
  await expect(actionStep.getByText("<img src=x onerror=alert(1)> Fix login", { exact: false })).toBeVisible();
  expect(await page.locator("img[src='x']").count()).toBe(0);
  await page.getByRole("button", { name: "Cancel run" }).click();
  await expect(page.getByRole("heading", { level: 1 }).getByText("Cancelled")).toBeVisible();
  expect(mock.calls.some((c) => c.path.endsWith("/workflow-runs/run-2/cancel"))).toBeTruthy();
});

test("turning a workflow on from the list, and the command palette entry", async ({ page }) => {
  await mockApi(page);
  const mock = await mockWorkflowsApi(page);
  mock.state.created = true;
  mock.state.name = "Weekly dev report";

  await page.goto(`/w/${WS_ID}/workflows`);
  const row = page.getByRole("listitem").filter({ hasText: "Weekly dev report" });
  await expect(row.getByText("Never run")).toBeVisible();
  await row.getByRole("switch").click();
  await expect(page.getByText("Weekly dev report is on")).toBeVisible();
  expect(mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ enabled: true });

  await page.getByRole("button", { name: /Search or jump to/ }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("workflow");
  await palette.getByRole("option", { name: /New workflow/ }).click();
  await expect(page.getByRole("dialog", { name: "New workflow" })).toBeVisible();
});
