import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * End-to-end run against the REAL stack: API + Postgres + Redis + Mailpit +
 * the demo MCP server. Skipped unless E2E_REAL_API=1.
 *
 *   E2E_REAL_API=1 PLAYWRIGHT_CHANNEL=chrome npx playwright test real-stack
 *
 * Env: MAILPIT_URL (default http://localhost:8025),
 *      DEMO_MCP_URL (default http://127.0.0.1:8765/mcp — needs the API's MCP dev flags).
 */

const REAL = process.env.E2E_REAL_API === "1";
const MAILPIT_URL = (process.env.MAILPIT_URL ?? "http://localhost:8025").replace(/\/$/, "");
const DEMO_MCP_URL = process.env.DEMO_MCP_URL ?? "http://127.0.0.1:8765/mcp";

test.skip(!REAL, "Set E2E_REAL_API=1 to run against the real backend");
test.describe.configure({ mode: "serial" });

interface MailpitSummary {
  ID: string;
  To: { Address: string }[];
  Subject: string;
}

/** Poll Mailpit until a message to `email` arrives, then pull the first link matching `pattern`. */
async function linkFromMailpit(request: APIRequestContext, email: string, pattern: RegExp): Promise<string> {
  let found: string | null = null;
  await expect
    .poll(
      async () => {
        const list = await request.get(`${MAILPIT_URL}/api/v1/messages?limit=50`);
        if (!list.ok()) return null;
        const body = (await list.json()) as { messages: MailpitSummary[] };
        const summary = body.messages.find((m) => m.To.some((to) => to.Address.toLowerCase() === email.toLowerCase()));
        if (!summary) return null;
        const message = await request.get(`${MAILPIT_URL}/api/v1/message/${summary.ID}`);
        const text = ((await message.json()) as { Text: string }).Text;
        found = pattern.exec(text)?.[0] ?? null;
        return found;
      },
      { message: `verification email for ${email}`, timeout: 20_000, intervals: [500, 1000, 2000] },
    )
    .not.toBeNull();
  return found as unknown as string;
}

/** A link in the workspace sidebar navigation (avoids clashes with in-page links of the same name). */
function sidebar(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name, exact: true });
}

/** Register through the UI, follow the Mailpit verification link and land in the app. */
async function signUp(
  page: Page,
  request: APIRequestContext,
  baseURL: string,
  user: { fullName: string; email: string; password: string },
) {
  await page.goto(`${baseURL}/register`);
  await page.getByLabel("Full name").fill(user.fullName);
  await page.getByLabel("Work email").fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();

  const link = await linkFromMailpit(request, user.email, /https?:\/\/\S+\/verify-email\?token=[\w-]+/);
  const token = new URL(link).searchParams.get("token");
  expect(token).toBeTruthy();
  // The email links to the operator's public web URL; follow the same path on the server under test.
  await page.goto(`${baseURL}/verify-email?token=${token}`);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  await page.getByRole("link", { name: "Continue to your workspace" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
}

async function createTeamWorkspace(page: Page, name: string) {
  await page.getByRole("button", { name: /Switch workspace/ }).first().click();
  await page.getByRole("menuitem", { name: "Create workspace" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Workspace name").fill(name);
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByRole("button", { name: `Current workspace: ${name}. Switch workspace` }).first()).toBeVisible();
}

async function openTool(page: Page, qualifiedName: string) {
  await page.getByRole("button", { name: `Inspect ${qualifiedName}` }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: qualifiedName })).toBeVisible();
  await sheet.getByRole("tab", { name: "Run test" }).click();
  return sheet;
}

async function enableTool(page: Page, qualifiedName: string) {
  const toggle = page.getByRole("switch", { name: `Enable ${qualifiedName}` });
  await expect(toggle).toBeEnabled();
  await toggle.click();
  await expect(page.getByRole("switch", { name: `Disable ${qualifiedName}` })).toBeChecked();
}

test("real stack: register → verify → MCP gateway → approvals → workspaces → settings → re-login", async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const stamp = Date.now().toString(36);
  const email = `e2e-${stamp}@example.com`;
  const password = `E2e-Pass-${stamp}-x9`;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await test.step("register and verify via Mailpit", async () => {
    await signUp(page, request, baseURL!, { fullName: "Real Stack", email, password });
  });

  const personalUrl = page.url();

  await test.step("overview renders real data", async () => {
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Real");
    await expect(page.getByRole("region", { name: "MCP server health" })).toContainText("No MCP servers registered yet");
    await expect(page.getByRole("region", { name: "Recent activity" })).toContainText("Workspace created");
    await expect(page.getByRole("region", { name: "Plan & usage" })).toContainText("Free");
  });

  await test.step("register the demo MCP server, test it and discover tools", async () => {
    await sidebar(page, "Custom MCP Servers").click();
    await expect(page.getByRole("heading", { name: "Custom MCP Servers" })).toBeVisible();
    await page.getByRole("button", { name: "Add MCP server" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Demo MCP");
    await dialog.getByLabel("Server URL").fill(DEMO_MCP_URL);
    await dialog.getByRole("button", { name: "Register server" }).click();

    await expect(page).toHaveURL(/\/mcp-servers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Demo MCP" })).toBeVisible();

    await page.getByRole("button", { name: "Test connection" }).click();
    await expect(page.getByText("Connection succeeded")).toBeVisible();
    await expect(page.getByText(/omnidesk-demo/).first()).toBeVisible();

    await page.getByRole("button", { name: "Discover tools" }).first().click();
    for (const tool of ["demo_mcp__echo", "demo_mcp__add", "demo_mcp__current_time", "demo_mcp__draft_note"]) {
      await expect(page.getByRole("button", { name: `Inspect ${tool}` })).toBeVisible();
    }
    // Everything starts disabled until reviewed.
    await expect(page.getByRole("switch", { name: "Enable demo_mcp__add" })).not.toBeChecked();
  });

  await test.step("enable `add` and run it (2 + 40 = 42)", async () => {
    await enableTool(page, "demo_mcp__add");
    const sheet = await openTool(page, "demo_mcp__add");
    await sheet.getByRole("spinbutton", { name: "a (required)" }).fill("2");
    await sheet.getByRole("spinbutton", { name: "b (required)" }).fill("40");
    await sheet.getByRole("button", { name: "Run tool" }).click();
    await expect(sheet.getByText("Untrusted tool output")).toBeVisible();
    await expect(sheet.getByText("42", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });

  await test.step("enable `draft_note`, run it, approve it", async () => {
    await expect(page.getByRole("combobox", { name: "Policy for demo_mcp__draft_note" })).toContainText("Require approval");
    await enableTool(page, "demo_mcp__draft_note");
    const sheet = await openTool(page, "demo_mcp__draft_note");
    await sheet.getByRole("textbox", { name: "title (required)" }).fill("E2E note");
    await sheet.getByRole("textbox", { name: "body (required)" }).fill("Written by the real-stack test");
    await sheet.getByRole("button", { name: "Run tool" }).click();
    await expect(sheet.getByText("Awaiting approval")).toBeVisible();
    await sheet.getByRole("button", { name: "Approve & run" }).click();
    await expect(sheet.getByText("Succeeded")).toBeVisible();
    await expect(sheet.getByText("Untrusted tool output")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await test.step("execution history shows both executions", async () => {
    await sidebar(page, "Execution History").click();
    await expect(page.getByRole("heading", { name: "Execution History" })).toBeVisible();
    const table = page.getByRole("table");
    await expect(table.getByText("demo_mcp__add")).toBeVisible();
    await expect(table.getByText("demo_mcp__draft_note")).toBeVisible();
    await expect(table.getByText("Succeeded")).toHaveCount(2);
  });

  await test.step("activity shows the audit trail", async () => {
    await sidebar(page, "Activity & Notifications").click();
    await expect(page.getByRole("heading", { name: "Activity & Notifications" })).toBeVisible();
    for (const action of ["mcp.server.created", "mcp.server.discovered", "mcp.tool.executed", "mcp.tool.approved"]) {
      await expect(page.getByText(action, { exact: true }).first()).toBeVisible();
    }
  });

  await test.step("overview reflects the new state", async () => {
    await sidebar(page, "Overview").click();
    const health = page.getByRole("region", { name: "MCP server health" });
    await expect(health).toContainText("Healthy");
    await expect(page.getByRole("region", { name: "Executions · last 24h" })).toContainText("2");
    await expect(page.getByRole("region", { name: "Recent executions" })).toContainText("demo_mcp__draft_note");
  });

  await test.step("other workspace pages render real data", async () => {
    await sidebar(page, "Applications").click();
    await expect(page.getByRole("heading", { name: "Custom MCP server" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Browse marketplace" }).first()).toBeVisible();

    await sidebar(page, "Team Workspace").click();
    await expect(page.getByRole("table").first()).toContainText(email);

    await sidebar(page, "Billing & Subscription").click();
    await expect(page.getByRole("heading", { name: "Plans", exact: true })).toBeVisible();
    await expect(page.getByText("Custom MCP servers").first()).toBeVisible();

    await sidebar(page, "Settings").click();
    await page.getByRole("tab", { name: "Security" }).click();
    await expect(page.getByText("This device")).toBeVisible();
  });

  await test.step("expired access token is refreshed transparently", async () => {
    const cookies = await page.context().cookies();
    expect(cookies.some((c) => c.name === "od_rt")).toBe(true);
    await page.context().clearCookies({ name: "od_at" });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    await expect.poll(async () => (await page.context().cookies()).some((c) => c.name === "od_at")).toBe(true);

    // Even with no page-visible cookie at all, /login restores the session from the
    // refresh token (Path=/api/v1/auth) and returns to the requested page.
    const target = page.url();
    await page.context().clearCookies({ name: "od_at" });
    await page.context().clearCookies({ name: "od_csrf" });
    await page.goto(target);
    await expect(page).toHaveURL(target);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  });

  let teamUrl = "";
  await test.step("create a team workspace and switch between workspaces", async () => {
    await createTeamWorkspace(page, `E2E Team ${stamp}`);
    await expect(page).not.toHaveURL(personalUrl);
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}$/);
    teamUrl = page.url();

    // Switch back to the personal workspace and then to the team again.
    await page.getByRole("button", { name: /Switch workspace/ }).first().click();
    await page.getByRole("menuitem", { name: /Real's Workspace|Workspace/ }).filter({ hasNotText: "E2E Team" }).first().click();
    await expect(page).toHaveURL(personalUrl);
    await page.getByRole("button", { name: /Switch workspace/ }).first().click();
    await page.getByRole("menuitem", { name: new RegExp(`E2E Team ${stamp}`) }).click();
    await expect(page).toHaveURL(teamUrl);
  });

  await test.step("settings: rename profile and workspace", async () => {
    await sidebar(page, "Settings").click();
    await page.getByLabel("Full name").fill("Real Stack Renamed");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved")).toBeVisible();

    await page.getByRole("tab", { name: "Workspace" }).click();
    await page.getByLabel("Name", { exact: true }).fill(`E2E Team ${stamp} Renamed`);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Workspace updated")).toBeVisible();
    await expect(page.getByRole("button", { name: `Current workspace: E2E Team ${stamp} Renamed. Switch workspace` }).first()).toBeVisible();
  });

  await test.step("log out and log back in", async () => {
    await page.getByRole("button", { name: "Account menu" }).first().click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // The session is really gone: protected routes bounce to sign-in.
    await page.goto(teamUrl);
    await expect(page).toHaveURL(/\/login\?next=/);

    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(teamUrl);
    await expect(page.getByRole("button", { name: "Account menu" }).first()).toContainText("Real Stack Renamed");
  });

  expect(pageErrors, pageErrors.join(" | ")).toEqual([]);
});

test("real stack: invite a teammate, accept, and see member-level permissions", async ({ page, browser, request, baseURL }) => {
  test.setTimeout(180_000);
  const stamp = Date.now().toString(36);
  const owner = { fullName: "Team Owner", email: `e2e-owner-${stamp}@example.com`, password: `Owner-Pass-${stamp}-1` };
  const invitee = { fullName: "Team Member", email: `e2e-member-${stamp}@example.com`, password: `Member-Pass-${stamp}-2` };

  const inviteePage = await (await browser.newContext()).newPage();
  try {
    await test.step("both people sign up", async () => {
      await signUp(page, request, baseURL!, owner);
      await signUp(inviteePage, request, baseURL!, invitee);
    });

    await test.step("personal workspaces can't invite", async () => {
      await sidebar(page, "Team Workspace").click();
      await expect(page.getByRole("button", { name: "Invite people" })).toBeDisabled();
    });

    let teamUrl = "";
    await test.step("owner creates a team workspace and invites the member", async () => {
      await createTeamWorkspace(page, `Invite Team ${stamp}`);
      teamUrl = page.url();
      await sidebar(page, "Team Workspace").click();
      await page.getByRole("button", { name: "Invite people" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Email").fill(invitee.email);
      await dialog.getByRole("button", { name: "Send invitation" }).click();
      await expect(page.getByText(`Invitation sent to ${invitee.email}`)).toBeVisible();
      await expect(page.getByRole("table").nth(1)).toContainText(invitee.email);
    });

    await test.step("member accepts from the email link", async () => {
      const link = await linkFromMailpit(request, invitee.email, /https?:\/\/\S+\/invite\/[\w-]+/);
      await inviteePage.goto(`${baseURL}${new URL(link).pathname}`);
      await expect(inviteePage.getByRole("heading", { name: `Join Invite Team ${stamp}` })).toBeVisible();
      await inviteePage.getByRole("button", { name: "Accept invitation" }).click();
      await expect(inviteePage).toHaveURL(teamUrl.replace(/^https?:\/\/[^/]+/, baseURL!));
    });

    await test.step("member sees member-level UI", async () => {
      // No billing for members (Activity shows only their inbox); MCP management is disabled with an explanation.
      const nav = inviteePage.getByRole("navigation", { name: "Workspace" });
      await expect(nav.getByRole("link", { name: "Custom MCP Servers", exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Activity & Notifications", exact: true })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Billing & Subscription", exact: true })).toHaveCount(0);
      await nav.getByRole("link", { name: "Custom MCP Servers", exact: true }).click();
      await expect(inviteePage.getByRole("button", { name: "Add MCP server" }).first()).toBeDisabled();
    });

    await test.step("owner sees the new member", async () => {
      await page.reload();
      await expect(page.getByRole("table").first()).toContainText(invitee.email);
    });
  } finally {
    await inviteePage.context().close();
  }
});
