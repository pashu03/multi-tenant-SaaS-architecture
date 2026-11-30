import { expect, test, type Route } from "@playwright/test";
import { mockApi, user, WS_ID } from "./fixtures";

/*
 * AI Assistant UI against a mocked API contract: streamed answers, tool-call cards, approval cards that
 * resume the conversation automatically, and the "not configured" state.
 */

const BASE = `**/api/v1/workspaces/${WS_ID}/assistant`;
const NOW = "2026-11-29T10:00:00Z";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function sse(route: Route, events: [string, unknown][]) {
  return route.fulfill({
    status: 200,
    contentType: "text/event-stream",
    body: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""),
  });
}

const status = {
  enabled: true,
  model: "gemini-3.5-flash-lite",
  credits_used: 3,
  credits_limit: 100,
  tools: [
    { name: "telegram__list_chats", title: "List chats", source: "Telegram (@desk_bot)", needs_approval: false },
    { name: "telegram__get_recent_messages", title: "Get recent messages", source: "Telegram (@desk_bot)", needs_approval: false },
    { name: "telegram__send_message", title: "Send message", source: "Telegram (@desk_bot)", needs_approval: true },
  ],
};

const pendingExecution = {
  id: "exec-send", server_id: null, connection_id: "conn-tg", server_name: "Telegram (@desk_bot)", tool_id: "t2",
  tool_name: "send_message", qualified_name: "telegram__send_message", status: "pending_approval", source: "assistant",
  arguments: { chat_id: 555, text: "Hello Sahil" }, result: null, error: null,
  requested_by: { id: user.id, full_name: user.full_name }, approved_by: null, duration_ms: null,
  created_at: NOW, started_at: null, finished_at: null,
};

test("chat streams an answer, shows tool calls, and resumes after approval", async ({ page }) => {
  await mockApi(page);
  let stage: "empty" | "answered" | "awaiting" | "done" = "empty";
  const conversation = { id: "conv-1", title: "Who messaged my bot?", status: "idle", created_at: NOW, updated_at: NOW };
  const userMsg = (id: string, text: string) => ({ id, role: "user", parts: [{ type: "text", text }], created_at: NOW });
  const detail = () => {
    const messages: unknown[] = [];
    if (stage !== "empty") {
      messages.push(userMsg("m1", "Who messaged my bot?"), {
        id: "m2", role: "assistant", created_at: NOW,
        parts: [
          { type: "text", text: "Let me check." },
          { type: "tool_call", tool_use_id: "tu1", title: "List chats", source: "Telegram (@desk_bot)", arguments: {}, status: "succeeded" },
          { type: "text", text: "**Sahil** messaged your bot." },
        ],
      });
    }
    if (stage === "awaiting" || stage === "done") {
      messages.push(userMsg("m3", "Say hello to Sahil"), {
        id: "m4", role: "assistant", created_at: NOW,
        parts: [{
          type: "tool_call", tool_use_id: "tu2", title: "Send message", source: "Telegram (@desk_bot)",
          arguments: pendingExecution.arguments, status: "pending_approval",
          execution: stage === "awaiting" ? pendingExecution : { ...pendingExecution, status: "succeeded" },
        }],
      });
    }
    if (stage === "done") messages.push({ id: "m5", role: "assistant", created_at: NOW, parts: [{ type: "text", text: "Sent! 👋" }] });
    return { ...conversation, status: stage === "awaiting" ? "awaiting_approval" : "idle", messages };
  };

  await page.route(`${BASE}/status`, (r) => json(r, status));
  await page.route(`${BASE}/conversations`, (r) =>
    r.request().method() === "POST" ? json(r, conversation, 201) : json(r, stage === "empty" ? [] : [conversation]),
  );
  await page.route(`${BASE}/conversations/conv-1`, (r) => json(r, detail()));
  await page.route(`${BASE}/conversations/conv-1/messages`, (r) => {
    const text = r.request().postDataJSON().text as string;
    if (text.startsWith("Who")) {
      stage = "answered";
      return sse(r, [
        ["text", { delta: "Let me check." }],
        ["tool_call", { tool_use_id: "tu1", name: "telegram__list_chats", title: "List chats", source: "Telegram (@desk_bot)", arguments: {} }],
        ["tool_result", { tool_use_id: "tu1", status: "succeeded", execution_id: "e1" }],
        ["text", { delta: "**Sahil** messaged your bot." }],
        ["done", { status: "idle" }],
      ]);
    }
    stage = "awaiting";
    return sse(r, [
      ["tool_call", { tool_use_id: "tu2", name: "telegram__send_message", title: "Send message", source: "Telegram (@desk_bot)", arguments: pendingExecution.arguments }],
      ["tool_result", { tool_use_id: "tu2", status: "pending_approval", execution_id: "exec-send" }],
      ["approval_required", { executions: [pendingExecution] }],
      ["done", { status: "awaiting_approval" }],
    ]);
  });
  let approved = false;
  await page.route(`**/api/v1/workspaces/${WS_ID}/mcp/executions/exec-send/approve`, (r) => {
    approved = true;
    return json(r, { ...pendingExecution, status: "succeeded" });
  });
  await page.route(`${BASE}/conversations/conv-1/continue`, (r) => {
    stage = "done";
    return sse(r, [["text", { delta: "Sent! 👋" }], ["done", { status: "idle" }]]);
  });

  await page.goto(`/w/${WS_ID}/assistant`);
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat.getByRole("heading", { name: "How can I help?" })).toBeVisible();
  await expect(chat.getByRole("button", { name: /Telegram bot/ })).toBeVisible(); // suggestion from connected tools
  await expect(chat.getByText("3 / 100 AI requests")).toBeVisible();

  await chat.getByRole("textbox", { name: "Message the assistant" }).fill("Who messaged my bot?");
  await chat.getByRole("textbox", { name: "Message the assistant" }).press("Enter");
  await expect(chat.getByText("Sahil", { exact: true })).toBeVisible(); // markdown bold rendered
  await expect(chat.locator("strong", { hasText: "Sahil" })).toBeVisible();
  await expect(chat.getByRole("button", { name: /List chats/ })).toContainText("Done");

  await chat.getByRole("textbox", { name: "Message the assistant" }).fill("Say hello to Sahil");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByText("The assistant wants to run")).toBeVisible();
  await expect(chat.getByRole("textbox", { name: "Message the assistant" })).toBeDisabled();
  await chat.getByRole("button", { name: "Approve & run" }).click();
  await expect(chat.getByText("Sent! 👋")).toBeVisible(); // resumed automatically after the decision
  expect(approved).toBe(true);
  await expect(chat.getByRole("textbox", { name: "Message the assistant" })).toBeEnabled();
});

test("explains when the assistant isn't configured", async ({ page }) => {
  await mockApi(page);
  await page.route(`${BASE}/status`, (r) => json(r, { ...status, enabled: false, tools: [] }));
  await page.route(`${BASE}/conversations`, (r) => json(r, []));
  await page.goto(`/w/${WS_ID}/assistant`);
  await expect(page.getByRole("heading", { name: "The AI assistant isn't switched on yet" })).toBeVisible();
  await expect(page.getByText("AI_API_KEY")).toBeVisible();
});
