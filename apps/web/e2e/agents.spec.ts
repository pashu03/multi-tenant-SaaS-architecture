import { expect, test, type Route } from "@playwright/test";
import { mockApi, user, WS_ID } from "./fixtures";

/* AI Agents UI against a mocked API contract: templates, editor, and a streamed run. */

const BASE = `**/api/v1/workspaces/${WS_ID}`;
const NOW = "2026-11-29T10:00:00Z";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

const options = [
  { key: "app:gmail/search_emails", title: "Search emails", app: "Gmail", description: "Find messages.", read_only: true, needs_approval: false },
  { key: "app:gmail/read_email", title: "Read email", app: "Gmail", description: "Full text.", read_only: true, needs_approval: false },
  { key: "app:gmail/send_email", title: "Send email", app: "Gmail", description: "Send.", read_only: false, needs_approval: true },
];

test("create an agent from a template and run it", async ({ page }) => {
  await mockApi(page);
  let created: Record<string, unknown> | null = null;
  const agentOut = () => ({
    id: "agent-1", ...created, created_by: { id: user.id, email: user.email, full_name: user.full_name },
    is_mine: true, can_edit: true, missing_tools: [], run_count: 0, last_run_at: null, created_at: NOW, updated_at: NOW,
  });
  let ran = false;

  await page.route(`${BASE}/agents`, (r) =>
    r.request().method() === "POST" ? ((created = r.request().postDataJSON()), json(r, agentOut(), 201)) : json(r, created ? [agentOut()] : []),
  );
  await page.route(`${BASE}/agents/tool-options`, (r) => json(r, options));
  await page.route(`${BASE}/agents/agent-1`, (r) => json(r, agentOut()));
  await page.route(`${BASE}/agents/agent-1/runs`, (r) => {
    if (r.request().method() === "GET") return json(r, ran ? [{ id: "run-1", title: "Check my inbox", status: "idle", created_at: NOW, updated_at: NOW }] : []);
    ran = true;
    const events: [string, unknown][] = [
      ["run", { conversation_id: "run-1", agent_id: "agent-1" }],
      ["text", { delta: "**Needs a reply:** Sahil asked about the launch." }],
      ["done", { status: "idle" }],
    ];
    return r.fulfill({ status: 200, contentType: "text/event-stream", body: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") });
  });
  await page.route(`${BASE}/assistant/status`, (r) => json(r, { enabled: true, model: "gemini-3.5-flash-lite", credits_used: 1, credits_limit: 100, tools: [] }));
  await page.route(`${BASE}/assistant/conversations/run-1`, (r) =>
    json(r, {
      id: "run-1", title: "Check my inbox", status: "idle", created_at: NOW, updated_at: NOW,
      messages: [
        { id: "m1", role: "user", created_at: NOW, parts: [{ type: "text", text: "Check my inbox" }] },
        { id: "m2", role: "assistant", created_at: NOW, parts: [{ type: "text", text: "**Needs a reply:** Sahil asked about the launch." }] },
      ],
    }),
  );

  await page.goto(`/w/${WS_ID}/agents`);
  await expect(page.getByRole("heading", { name: "AI Agents", level: 1 })).toBeVisible();
  await page.getByRole("region", { name: "Start from a template" }).getByRole("button", { name: /Inbox triage/ }).click();

  const editor = page.getByRole("dialog", { name: "New agent" });
  await expect(editor.getByLabel("Name")).toHaveValue("Inbox triage");
  await expect(editor.getByRole("checkbox", { name: /Search emails/ })).toBeChecked();
  await expect(editor.getByRole("checkbox", { name: /Send email/ })).not.toBeChecked();
  await expect(editor.getByRole("radio", { name: /Read-only/ })).toBeChecked();
  await editor.getByLabel("Step limit").fill("5");
  await editor.getByRole("button", { name: "Create agent" }).click();

  await expect(page).toHaveURL(new RegExp(`/w/${WS_ID}/agents/agent-1$`));
  expect(created).toMatchObject({ name: "Inbox triage", approval_mode: "read_only", max_steps: 5, tools: ["app:gmail/search_emails", "app:gmail/read_email"] });
  await expect(page.getByRole("heading", { name: "Give Inbox triage a task" })).toBeVisible();

  const chat = page.getByRole("region", { name: "Chat" });
  await chat.getByRole("textbox", { name: "Message the assistant" }).fill("Check my inbox");
  await chat.getByRole("textbox", { name: "Message the assistant" }).press("Enter");
  await expect(chat.locator("strong", { hasText: "Needs a reply:" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Conversations" })).toContainText("Check my inbox");
});
