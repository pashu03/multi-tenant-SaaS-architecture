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
  const runner = page.getByRole("dialog", { name: "telegram__list_chats" });
  // App actions open straight on the Run form.
  await runner.getByRole("button", { name: "Run tool" }).click();
  await expect(runner).toContainText("Sahil");
});
