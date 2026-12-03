import { expect, test, type Route } from "@playwright/test";
import { mockApi, user, WS_ID } from "./fixtures";

/*
 * Applications page against a mocked API contract: priority apps first, OAuth hand-off to the
 * provider, Telegram token connect, and running an action of a connected app.
 */

const PRIORITY = ["github", "gmail", "linkedin", "google_calendar", "google_drive", "google_sheets", "telegram"];
const NAMES: Record<string, string> = {
  github: "GitHub",
  gmail: "Gmail",
  linkedin: "LinkedIn",
  google_calendar: "Google Calendar",
  google_drive: "Google Drive",
  google_sheets: "Google Sheets",
  telegram: "Telegram",
};

const catalog = [
  ...PRIORITY.map((key) => ({
    key,
    name: NAMES[key],
    description: `${NAMES[key]} description`,
    category: "productivity",
    auth_type: key === "telegram" ? "api_key" : "oauth2",
    capabilities: ["read"],
    status: "available",
    status_note: null,
    docs_url: null,
    connect_via: "native",
    priority: true,
    // LinkedIn isn't configured on this mocked server.
    connectable: key !== "linkedin",
    setup_hint: key === "linkedin" ? "Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET." : null,
  })),
  {
    key: "slack", name: "Slack", description: "Channels", category: "communication", auth_type: "oauth2",
    capabilities: [], status: "in_development", status_note: null, docs_url: null, connect_via: "native",
    priority: false, connectable: false, setup_hint: null,
  },
];

const telegramConnection = {
  id: "conn-tg",
  connector_key: "telegram",
  connector_name: "Telegram",
  slug: "telegram",
  account_label: "@desk_bot",
  scopes: [],
  status: "active",
  last_error: null,
  last_used_at: null,
  created_at: "2026-11-29T10:00:00Z",
  owner: { id: user.id, email: user.email, full_name: user.full_name },
  is_mine: true,
  tool_count: 4,
  enabled_tool_count: 4,
};

const telegramTools = [
  {
    id: "tg-tool-1", server_id: null, connection_id: "conn-tg", server_name: "Telegram (@desk_bot)", name: "list_chats",
    qualified_name: "telegram__list_chats", title: "List chats", description: "Chats your bot received messages from.",
    input_schema: { type: "object", properties: {}, required: [] }, output_schema: null,
    annotations: { read_only_hint: true }, enabled: true, policy: "allow", review_state: "approved",
    previous_definition: null, is_available: true, definition_hash: "sha256:x", first_seen_at: "2026-11-29T10:00:00Z",
    last_seen_at: "2026-11-29T10:00:00Z", updated_at: "2026-11-29T10:00:00Z",
  },
];

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

test("priority apps come first; OAuth apps hand off to the provider", async ({ page }) => {
  await mockApi(page);
  await page.route("**/api/v1/integrations/catalog**", (route) => json(route, catalog));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/github/authorize`, (route) =>
    json(route, { authorization_url: "https://github.com/login/oauth/authorize?client_id=test&state=abc" }),
  );
  // Don't actually leave for github.com: capture the navigation.
  await page.route("https://github.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<h1>GitHub sign-in (mock)</h1>" }),
  );

  await page.goto(`/w/${WS_ID}/applications`);
  const priority = page.getByRole("region", { name: "Priority apps" });
  await expect(priority.getByRole("heading", { level: 3 })).toHaveText(PRIORITY.map((k) => NAMES[k]));
  // Not-configured apps explain why instead of failing on click (owners see the setup hint).
  const linkedin = priority.getByRole("listitem").filter({ hasText: "LinkedIn" });
  await expect(linkedin).toContainText("Set LINKEDIN_CLIENT_ID");
  await expect(linkedin.getByRole("button", { name: "Connect" })).toBeDisabled();
  // Other catalog items are listed below, not mixed in with the priority apps.
  await expect(page.getByRole("region", { name: "More integrations" })).toContainText("Slack");

  const github = priority.getByRole("listitem").filter({ hasText: "GitHub" });
  await github.getByRole("button", { name: "Connect" }).click();
  await expect(page).toHaveURL(/github\.com\/login\/oauth\/authorize/);
  await expect(page.getByRole("heading", { name: "GitHub sign-in (mock)" })).toBeVisible();
});

test("connect Telegram with a bot token, then run one of its actions", async ({ page }) => {
  await mockApi(page);
  let connected = false;
  let sentBody: unknown = null;
  await page.route("**/api/v1/integrations/catalog**", (route) => json(route, catalog));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections`, (route) => json(route, connected ? [telegramConnection] : []));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/telegram/token`, (route) => {
    sentBody = route.request().postDataJSON();
    expect(route.request().headers()["x-csrf-token"]).toBe("csrf-token");
    connected = true;
    return json(route, telegramConnection, 201);
  });
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/conn-tg/tools`, (route) => json(route, telegramTools));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/conn-tg/tools/tg-tool-1/execute`, (route) =>
    json(route, {
      id: "exec-tg", server_id: null, connection_id: "conn-tg", server_name: "Telegram (@desk_bot)", tool_id: "tg-tool-1",
      tool_name: "list_chats", qualified_name: "telegram__list_chats", status: "succeeded", source: "manual",
      arguments: {}, error: null, requested_by: { id: user.id, full_name: user.full_name }, approved_by: null,
      duration_ms: 120, created_at: "2026-11-29T10:01:00Z", started_at: "2026-11-29T10:01:00Z",
      finished_at: "2026-11-29T10:01:00Z",
      result: { is_error: false, truncated: false, structured_content: { chats: [{ id: 555, name: "Sahil" }] },
                content: [{ type: "text", text: "{\"chats\": [{\"id\": 555, \"name\": \"Sahil\"}]}" }] },
    }),
  );

  await page.goto(`/w/${WS_ID}/applications`);
  const telegram = page.getByRole("region", { name: "Priority apps" }).getByRole("listitem").filter({ hasText: "Telegram" });
  await telegram.getByRole("button", { name: "Connect" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect Telegram" });
  await expect(dialog).toContainText("@BotFather");
  await dialog.getByLabel("Bot token").fill("123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByText("Telegram connected as @desk_bot")).toBeVisible();
  expect(sentBody).toEqual({
    token: "123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
  });

  const mine = page.getByRole("region", { name: "Your connected apps" });
  await expect(mine).toContainText("@desk_bot");
  await mine.getByRole("button", { name: "Open" }).click();
  const sheet = page.getByRole("dialog", { name: "Telegram" });
  await expect(sheet).toContainText("Only you can run them");
  await sheet.getByRole("button", { name: "Run" }).click();
  // Running an action happens inside the same popup (no stacked panels).
  const runner = page.getByRole("dialog", { name: "List chats" });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await runner.getByRole("button", { name: "Run tool" }).click();
  await expect(runner.getByRole("list", { name: "Chats" })).toContainText("Sahil");
  await expect(runner.getByText('"chats"')).toHaveCount(0); // a readable view, not raw JSON
  await runner.getByRole("tab", { name: "Raw data" }).click();
  await expect(runner).toContainText('"name": "Sahil"');
  await runner.getByRole("button", { name: "All actions" }).click();
  await expect(page.getByRole("dialog", { name: "Telegram" })).toContainText("Only you can run them");
});

test("Gmail search results show as an inbox, safely", async ({ page }) => {
  await mockApi(page);
  const gmail = {
    ...telegramConnection, id: "conn-gm", connector_key: "gmail", connector_name: "Gmail", slug: "gmail",
    account_label: "me@example.com",
  };
  const tool = {
    ...telegramTools[0], id: "gm-tool-1", connection_id: "conn-gm", server_name: "Gmail (me@example.com)",
    name: "search_emails", qualified_name: "gmail__search_emails", title: "Search emails",
  };
  const readTool = { ...tool, id: "gm-tool-2", name: "read_email", qualified_name: "gmail__read_email", title: "Read email" };
  let readArgs: unknown = null;
  const messages = [
    { id: "m1", thread_id: "t1", from: "Dribbble <no-reply@dribbble.com>", to: "me@example.com",
      subject: "Fitting a Brand Story", date: "Thu, 03 Dec 2026 04:15:58 +0000", snippet: "Plus, FMCG brand loyalty", unread: true },
    { id: "m2", thread_id: "t2", from: "\"Evil\" <x@evil.test>", to: "me@example.com",
      subject: "<img src=x onerror=alert(1)> invoice", date: "Mon, 30 Nov 2026 09:00:00 +0000",
      snippet: "javascript:alert(1)", unread: false },
  ];
  await page.route("**/api/v1/integrations/catalog**", (route) => json(route, catalog));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections`, (route) => json(route, [gmail]));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/conn-gm/tools`, (route) => json(route, [tool, readTool]));
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/conn-gm/tools/gm-tool-2/execute`, (route) => {
    readArgs = route.request().postDataJSON();
    const email = { id: "m1", thread_id: "t1", from: "Dribbble <no-reply@dribbble.com>", to: "me@example.com", cc: null,
      subject: "Fitting a Brand Story", date: "Thu, 03 Dec 2026 04:15:58 +0000", body: "Full newsletter body text.",
      body_truncated: false, attachments: ["brief.pdf"] };
    return json(route, {
      id: "exec-read", server_id: null, connection_id: "conn-gm", server_name: "Gmail (me@example.com)", tool_id: "gm-tool-2",
      tool_name: "read_email", qualified_name: "gmail__read_email", status: "succeeded", source: "manual", arguments: {},
      error: null, requested_by: { id: user.id, full_name: user.full_name }, approved_by: null, duration_ms: 300,
      created_at: "2026-12-03T10:02:00Z", started_at: "2026-12-03T10:02:00Z", finished_at: "2026-12-03T10:02:00Z",
      result: { is_error: false, truncated: false, structured_content: email, content: [{ type: "text", text: JSON.stringify(email) }] },
    });
  });
  await page.route(`**/api/v1/workspaces/${WS_ID}/connections/conn-gm/tools/gm-tool-1/execute`, (route) =>
    json(route, {
      id: "exec-gm", server_id: null, connection_id: "conn-gm", server_name: "Gmail (me@example.com)", tool_id: "gm-tool-1",
      tool_name: "search_emails", qualified_name: "gmail__search_emails", status: "succeeded", source: "manual",
      arguments: {}, error: null, requested_by: { id: user.id, full_name: user.full_name }, approved_by: null,
      duration_ms: 1280, created_at: "2026-12-03T10:01:00Z", started_at: "2026-12-03T10:01:00Z",
      finished_at: "2026-12-03T10:01:01Z",
      result: { is_error: false, truncated: false, structured_content: { messages, result_size_estimate: 2 },
                content: [{ type: "text", text: JSON.stringify({ messages }) }] },
    }),
  );

  await page.goto(`/w/${WS_ID}/applications`);
  await page.getByRole("region", { name: "Your connected apps" }).getByRole("button", { name: "Open" }).click();
  await page.getByRole("dialog", { name: "Gmail" }).getByRole("listitem").filter({ hasText: "Search emails" })
    .getByRole("button", { name: "Run" }).click();
  const results = page.getByRole("dialog", { name: "Search emails" });
  await results.getByRole("button", { name: "Run tool" }).click();
  const inbox = results.getByRole("list", { name: "Emails" });
  await expect(inbox.getByRole("listitem")).toHaveCount(2);
  await expect(inbox).toContainText("Dribbble");
  await expect(inbox).toContainText("Fitting a Brand Story");
  // Hostile content is shown as text, never as markup or a link.
  await expect(inbox).toContainText("<img src=x onerror=alert(1)> invoice");
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(await results.locator("a[href^='javascript']").count()).toBe(0);
  // Expanding a message offers to open it in full: no copying ids between actions.
  await inbox.getByRole("button", { name: /Fitting a Brand Story/ }).click();
  await inbox.getByRole("button", { name: "Open full email" }).click();
  await expect(inbox).toContainText("Full newsletter body text.");
  await expect(inbox).toContainText("brief.pdf");
  expect(readArgs).toEqual({ arguments: { message_id: "m1" } });
});
