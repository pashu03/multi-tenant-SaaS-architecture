import { expect, test } from "@playwright/test";
import { mockApi, WS_ID } from "./fixtures";
import { mockMarketplaceApi, NEW_SERVER_ID } from "./marketplace-fixtures";

const PAGE = `/w/${WS_ID}/mcp-marketplace`;

test.describe("MCP Marketplace", () => {
  test("browse, filter and install a public server, landing on its server page", async ({ page }) => {
    await mockApi(page);
    const state = await mockMarketplaceApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "MCP Marketplace", level: 1 })).toBeVisible();
    const grid = page.getByRole("list", { name: "Marketplace servers" });
    await expect(grid.getByRole("heading", { name: "DeepWiki" })).toBeVisible();
    await expect(grid.getByRole("heading", { name: "GitHub" })).toBeVisible();

    // Filter by category, then search.
    await page.getByRole("radio", { name: "Search" }).click();
    await expect(grid.getByRole("heading", { name: "Exa Search" })).toBeVisible();
    await expect(grid.getByRole("heading", { name: "DeepWiki" })).toHaveCount(0);
    await page.getByRole("radio", { name: "All" }).click();
    await page.getByRole("searchbox", { name: "Search the marketplace" }).fill("wiki");
    await expect(grid.getByRole("heading", { name: "DeepWiki" })).toBeVisible();
    await expect(grid.getByRole("heading", { name: "Exa Search" })).toHaveCount(0);

    // Verification details list the tools OmniDesk found.
    await page.getByRole("button", { name: /Verified — show verification details for DeepWiki/ }).click();
    await expect(page.getByText("3 tools found")).toBeVisible();
    await expect(page.getByText("ask_wiki_question")).toBeVisible();
    await expect(page.getByText("2026-07-28")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Install DeepWiki" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("https://mcp.deepwiki.com/mcp")).toBeVisible();
    await expect(dialog.getByText(/Every tool starts disabled/)).toBeVisible();
    await expect(dialog.getByLabel(/token/i)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Install" }).click();
    await expect(page).toHaveURL(new RegExp(`/mcp-servers/${NEW_SERVER_ID}$`));
    await expect(page.getByText("DeepWiki installed")).toBeVisible();
    await expect(page.getByText(/Found 3 tools/)).toBeVisible();
    expect(state.installs).toEqual([{ slug: "deepwiki", body: {} }]);

    // Back in the marketplace it shows as installed.
    await page.goto(PAGE);
    await expect(page.getByRole("link", { name: "Open" })).toHaveAttribute(
      "href",
      `/w/${WS_ID}/mcp-servers/${NEW_SERVER_ID}`,
    );
  });

  test("a token listing requires the credential and sends it once", async ({ page }) => {
    await mockApi(page);
    const state = await mockMarketplaceApi(page);
    await page.goto(PAGE);
    await page.getByRole("button", { name: "Install GitHub" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/fine-grained personal access token/)).toBeVisible();
    const install = dialog.getByRole("button", { name: "Install" });
    await expect(install).toBeDisabled();
    const token = dialog.getByLabel("Access token");
    await expect(token).toHaveAttribute("type", "password");
    await token.fill("github_pat_example");
    await dialog.getByLabel("Display name (optional)").fill("Work GitHub");
    await install.click();
    await expect(page).toHaveURL(new RegExp(`/mcp-servers/${NEW_SERVER_ID}$`));
    expect(state.installs).toEqual([{ slug: "github", body: { name: "Work GitHub", credential: "github_pat_example" } }]);
  });

  test("OAuth listings are shown honestly and can't be installed", async ({ page }) => {
    await mockApi(page);
    await mockMarketplaceApi(page);
    await page.goto(PAGE);
    const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Linear" }) });
    await expect(card.getByText("Needs sign-in (OAuth) — coming soon")).toBeVisible();
    await expect(card.getByRole("button", { name: "Install Linear" })).toBeDisabled();
    await card.getByRole("button", { name: "Install Linear" }).locator("..").hover();
    await expect(page.getByRole("tooltip")).toContainText("OAuth");
  });

  test("non-admins don't see listing management", async ({ page }) => {
    await mockApi(page);
    await mockMarketplaceApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "DeepWiki" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Manage listings" })).toHaveCount(0);
  });

  test("platform admins create, verify and publish listings", async ({ page }) => {
    await mockApi(page);
    const state = await mockMarketplaceApi(page, { admin: true });
    await page.goto(PAGE);
    await page.getByRole("tab", { name: "Manage listings" }).click();
    const table = page.getByRole("table");
    await expect(table.getByRole("row").filter({ hasText: "mcp.deepwiki.com" })).toBeVisible();

    await page.getByRole("button", { name: "New listing" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Astro Docs");
    await dialog.getByLabel("Slug").fill("astro-docs");
    await dialog.getByLabel("Publisher").fill("Astro");
    await dialog.getByLabel("Description").fill("Search the Astro documentation.");
    await dialog.getByLabel("Server URL").fill("https://169.254.169.254/mcp");
    await dialog.getByRole("button", { name: "Create listing" }).click();
    await expect(dialog.getByText("cloud metadata endpoints are never allowed")).toBeVisible();
    await dialog.getByLabel("Server URL").fill("https://mcp.docs.astro.build/mcp");
    await dialog.getByRole("button", { name: "Create listing" }).click();
    await expect(dialog).toBeHidden();

    const row = table.getByRole("row").filter({ hasText: "Astro Docs" });
    await expect(row.getByText("Not checked yet")).toBeVisible();
    await row.getByRole("button", { name: "Verify Astro Docs now" }).click();
    await expect(row.getByText("Verified")).toBeVisible();
    const publish = row.getByRole("switch", { name: "Publish Astro Docs" });
    await expect(publish).not.toBeChecked();
    await publish.click();
    await expect(row.getByRole("switch", { name: "Unpublish Astro Docs" })).toBeChecked();
    const created = state.listings.find((l) => l.slug === "astro-docs");
    expect(created?.published).toBe(true);
    expect(created?.source).toBe("admin");

    // Published listings appear in Browse.
    await page.getByRole("tab", { name: "Browse" }).click();
    await expect(page.getByRole("list", { name: "Marketplace servers" }).getByRole("heading", { name: "Astro Docs" })).toBeVisible();
  });
});
