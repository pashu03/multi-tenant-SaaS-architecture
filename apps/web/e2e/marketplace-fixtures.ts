import type { Page, Route } from "@playwright/test";
import type { MarketplaceListing } from "../lib/api/types";
import { server, user, WS_ID } from "./fixtures";

/*
 * Stateful mock of the MCP Marketplace API (docs/MARKETPLACE.md). Test double only.
 * Register AFTER mockApi(): Playwright matches the most recently registered route first.
 */

const CHECKED = new Date(Date.now() - 2 * 3600_000).toISOString();
export const NEW_SERVER_ID = "0190e0e0-0000-7000-8000-0000000000bb";

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

function listing(
  over: Partial<MarketplaceListing> & Pick<MarketplaceListing, "slug" | "name" | "publisher" | "description" | "url">,
): MarketplaceListing {
  return {
    id: `lst-${over.slug}`,
    category: "developer",
    tags: [],
    transport: "streamable_http",
    auth_type: "none",
    auth_header_name: null,
    auth_help: null,
    docs_url: null,
    source: "curated",
    published: true,
    installable: true,
    installed_server_id: null,
    verification: {
      status: "verified",
      checked_at: CHECKED,
      protocol_version: "2026-07-28",
      server_info: { name: over.name, version: "1.0.0" },
      tools: [],
      error: null,
    },
    ...over,
  };
}

export function initialListings(): MarketplaceListing[] {
  return [
    listing({
      slug: "deepwiki",
      name: "DeepWiki",
      publisher: "Cognition",
      description: "Ask questions about any public GitHub repository's documentation.",
      category: "docs",
      tags: ["docs", "github"],
      url: "https://mcp.deepwiki.com/mcp",
      docs_url: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
      verification: {
        status: "verified",
        checked_at: CHECKED,
        protocol_version: "2026-07-28",
        server_info: { name: "DeepWiki", version: "4.0.2" },
        tools: [
          { name: "ask_wiki_question", description: "Ask any question about a GitHub repository." },
          { name: "read_wiki_contents", description: "View documentation about a repository." },
          { name: "read_wiki_structure", description: "List documentation topics." },
        ],
        error: null,
      },
    }),
    listing({
      slug: "exa",
      name: "Exa Search",
      publisher: "Exa",
      description: "Web search and page fetching for AI agents.",
      category: "search",
      tags: ["search", "web"],
      url: "https://mcp.exa.ai/mcp",
    }),
    listing({
      slug: "github",
      name: "GitHub",
      publisher: "GitHub",
      description: "Repositories, issues and pull requests through GitHub's official MCP server.",
      category: "developer",
      auth_type: "bearer",
      auth_help: "Create a fine-grained personal access token at github.com/settings/tokens.",
      url: "https://api.githubcopilot.com/mcp/",
      verification: {
        status: "auth_required",
        checked_at: CHECKED,
        protocol_version: null,
        server_info: null,
        tools: [],
        error: "The server asked for credentials (HTTP 401).",
      },
    }),
    listing({
      slug: "linear",
      name: "Linear",
      publisher: "Linear",
      description: "Issues and projects in Linear.",
      category: "productivity",
      auth_type: "oauth",
      installable: false,
      url: "https://mcp.linear.app/mcp",
      verification: {
        status: "auth_required",
        checked_at: CHECKED,
        protocol_version: null,
        server_info: null,
        tools: [],
        error: null,
      },
    }),
  ];
}

export async function mockMarketplaceApi(page: Page, options: { admin?: boolean } = {}) {
  const state = { listings: initialListings(), installs: [] as { slug: string; body: unknown }[] };
  const ws = `/workspaces/${WS_ID}`;

  if (options.admin) {
    await page.route("**/api/v1/me", (route) => json(route, { ...user, is_platform_admin: true }));
  }

  await page.route(`**/api/v1/workspaces/${WS_ID}/marketplace**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/v1", "");
    if (request.method() === "GET" && path === `${ws}/marketplace`) {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const category = url.searchParams.get("category");
      return json(
        route,
        state.listings.filter(
          (l) =>
            l.published &&
            (!category || l.category === category) &&
            (!q || `${l.name} ${l.publisher} ${l.description} ${l.tags.join(" ")}`.toLowerCase().includes(q)),
        ),
      );
    }
    const install = path.match(/\/marketplace\/([^/]+)\/install$/);
    if (request.method() === "POST" && install) {
      const slug = install[1];
      const body = (request.postDataJSON() ?? {}) as { credential?: string; name?: string };
      state.installs.push({ slug, body });
      const item = state.listings.find((l) => l.slug === slug);
      if (!item) return json(route, { code: "listing_not_found", detail: "Not found" }, 404);
      if (!item.installable) return json(route, { code: "not_installable", detail: "Needs OAuth." }, 409);
      if ((item.auth_type === "bearer" || item.auth_type === "api_key") && !body.credential) {
        return json(route, { code: "credential_required", detail: "This server needs a token." }, 422);
      }
      item.installed_server_id = NEW_SERVER_ID;
      return json(
        route,
        {
          server: { ...server, id: NEW_SERVER_ID, name: body.name || item.name, slug: item.slug, url: item.url },
          discovery: {
            added: item.verification.tools.length,
            updated: 0,
            removed: 0,
            changed_requiring_review: 0,
            rejected: [],
            tools: item.verification.tools.map((t, i) => ({ id: `t-${i}`, name: t.name })),
            resources_count: 0,
            prompts_count: 0,
          },
          discovery_error: null,
        },
        201,
      );
    }
    return route.fallback();
  });

  // The server page the install lands on.
  await page.route(`**/api/v1/workspaces/${WS_ID}/mcp/servers/${NEW_SERVER_ID}**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(NEW_SERVER_ID)) {
      const item = state.listings.find((l) => l.installed_server_id === NEW_SERVER_ID);
      return json(route, { ...server, id: NEW_SERVER_ID, name: item?.name ?? "Installed", url: item?.url ?? server.url });
    }
    return json(route, []);
  });

  await page.route("**/api/v1/admin/marketplace**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    const method = request.method();
    if (!options.admin) return json(route, { code: "forbidden", detail: "Platform admins only." }, 403);
    if (method === "GET" && path === "/admin/marketplace") return json(route, state.listings);
    if (method === "POST" && path === "/admin/marketplace") {
      const body = request.postDataJSON() as MarketplaceListing;
      if (state.listings.some((l) => l.slug === body.slug)) {
        return json(route, { code: "slug_taken", detail: "Slug taken" }, 409);
      }
      if (String(body.url).includes("169.254")) {
        return json(
          route,
          { code: "url_not_allowed", detail: "Blocked.", errors: [{ loc: ["body", "url"], msg: "cloud metadata endpoints are never allowed" }] },
          422,
        );
      }
      const created = listing({
        ...body,
        source: "admin",
        verification: { status: "unverified", checked_at: null, protocol_version: null, server_info: null, tools: [], error: null },
      });
      state.listings.push(created);
      return json(route, created, 201);
    }
    const match = path.match(/^\/admin\/marketplace\/([^/]+)(\/verify)?$/);
    const item = match ? state.listings.find((l) => l.id === match[1]) : undefined;
    if (!match || !item) return json(route, { code: "not_found" }, 404);
    if (method === "POST" && match[2]) {
      item.verification = {
        status: "verified",
        checked_at: new Date().toISOString(),
        protocol_version: "2025-06-18",
        server_info: { name: item.name, version: "2.0.0" },
        tools: [{ name: "search_docs", description: "Search the documentation." }],
        error: null,
      };
      return json(route, item);
    }
    if (method === "PATCH") {
      Object.assign(item, request.postDataJSON());
      return json(route, item);
    }
    if (method === "DELETE") {
      state.listings = state.listings.filter((l) => l !== item);
      return route.fulfill({ status: 204 });
    }
    return json(route, { code: "not_found" }, 404);
  });

  return state;
}
