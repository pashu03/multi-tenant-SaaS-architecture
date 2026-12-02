import type { Page, Route } from "@playwright/test";
import type {
  AskResult,
  KnowledgeDocument,
  KnowledgeDocumentDetail,
  SearchHistoryEntry,
  UniversalResults,
} from "../lib/api/types";
import { user, workspace, WS_ID } from "./fixtures";

/*
 * Stateful mock of the Knowledge Base & Universal Search API (docs/KNOWLEDGE.md). Test double only.
 * Register AFTER mockApi(): Playwright matches the most recently registered route first.
 */

const NOW = new Date().toISOString();
const WS = `/workspaces/${WS_ID}`;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

export function doc(over: Partial<KnowledgeDocument> & Pick<KnowledgeDocument, "id" | "title">): KnowledgeDocument {
  return {
    source_type: "file",
    filename: `${over.title.toLowerCase().replace(/\s+/g, "-")}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 182_344,
    source_url: null,
    visibility: "workspace",
    ai_allowed: true,
    status: "ready",
    error: null,
    chunk_count: 3,
    char_count: 5_200,
    semantic: true,
    owner: { id: user.id, full_name: user.full_name },
    is_mine: true,
    created_at: NOW,
    updated_at: NOW,
    ...over,
  };
}

export const HANDBOOK_ID = "doc-handbook";

export interface KnowledgeState {
  documents: KnowledgeDocument[];
  history: SearchHistoryEntry[];
  uploads: { title: string | null; visibility: string | null; ai_allowed: string | null; filename: string | null }[];
  patches: { id: string; body: Record<string, unknown> }[];
  searches: URLSearchParams[];
  asks: Record<string, unknown>[];
  /** GET polls remaining before a new document becomes ready. */
  processingPolls: Map<string, number>;
}

export async function mockKnowledgeApi(page: Page) {
  const state: KnowledgeState = {
    documents: [
      doc({ id: HANDBOOK_ID, title: "Employee handbook", chunk_count: 12 }),
      doc({
        id: "doc-notes",
        title: "Private notes",
        source_type: "text",
        filename: null,
        mime_type: "text/plain",
        size_bytes: 900,
        visibility: "private",
        ai_allowed: false,
        semantic: false,
      }),
    ],
    history: [{ id: "h1", query: "refund policy", kind: "ask", created_at: NOW }],
    uploads: [],
    patches: [],
    searches: [],
    asks: [],
    processingPolls: new Map(),
  };
  let counter = 0;

  const advance = () => {
    for (const d of state.documents) {
      const left = state.processingPolls.get(d.id);
      if (left === undefined) continue;
      if (left <= 0) {
        Object.assign(d, { status: "ready", chunk_count: 4, char_count: 4_000, semantic: d.ai_allowed });
        state.processingPolls.delete(d.id);
      } else state.processingPolls.set(d.id, left - 1);
    }
  };

  const detail = (d: KnowledgeDocument): KnowledgeDocumentDetail => ({
    ...d,
    chunks:
      d.status === "ready"
        ? [
            { id: `${d.id}-c0`, ordinal: 0, location: "Page 1", text: `Introduction to ${d.title}.` },
            { id: `${d.id}-c1`, ordinal: 1, location: "Page 3", text: "Refunds are issued within 14 days of purchase." },
          ]
        : [],
  });

  // The workspace with the knowledge permission (members and above have it).
  await page.route(`**/api/v1${WS}`, (route) =>
    json(route, { ...workspace, permissions: [...workspace.permissions, "knowledge.create"] }),
  );

  await page.route(`**/api/v1${WS}/knowledge/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(`/api/v1${WS}`, "");
    const method = request.method();
    if (method !== "GET" && request.headers()["x-csrf-token"] !== "csrf-token") {
      return json(route, { code: "csrf_failed" }, 403);
    }

    if (path === "/knowledge/documents" && method === "GET") {
      advance();
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const status = url.searchParams.get("status");
      return json(
        route,
        state.documents.filter((d) => (!q || d.title.toLowerCase().includes(q)) && (!status || d.status === status)),
      );
    }

    if (path === "/knowledge/documents" && method === "POST") {
      const body = request.postDataBuffer()?.toString("latin1") ?? "";
      const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(body)?.[1] ?? null;
      const filename = /name="file"; filename="([^"]+)"/.exec(body)?.[1] ?? null;
      state.uploads.push({ title: field("title"), visibility: field("visibility"), ai_allowed: field("ai_allowed"), filename });
      if (filename?.startsWith("too-many")) {
        return json(route, { code: "plan_limit", detail: "Your Free plan allows 25 documents." }, 402);
      }
      const created = doc({
        id: `doc-new-${++counter}`,
        title: field("title") || (filename ?? "Upload"),
        filename,
        visibility: (field("visibility") as KnowledgeDocument["visibility"]) ?? "private",
        ai_allowed: field("ai_allowed") !== "false",
        status: "processing",
        chunk_count: 0,
        char_count: 0,
        semantic: false,
      });
      state.documents.unshift(created);
      state.processingPolls.set(created.id, 1);
      return json(route, created, 201);
    }

    if (path === "/knowledge/documents/url" && method === "POST") {
      const body = request.postDataJSON() as { url: string; title?: string; visibility?: string; ai_allowed?: boolean };
      if (body.url.includes("169.254") || body.url.startsWith("http://")) {
        return json(
          route,
          { code: "url_not_allowed", detail: "Blocked.", errors: [{ loc: ["body", "url"], msg: "only https:// URLs are allowed" }] },
          422,
        );
      }
      const created = doc({
        id: `doc-url-${++counter}`,
        title: body.title || new URL(body.url).hostname,
        source_type: "url",
        filename: null,
        mime_type: "text/html",
        source_url: body.url,
        visibility: (body.visibility as KnowledgeDocument["visibility"]) ?? "private",
        ai_allowed: body.ai_allowed ?? true,
        status: "processing",
        semantic: false,
      });
      state.documents.unshift(created);
      state.processingPolls.set(created.id, 1);
      return json(route, created, 201);
    }

    if (path === "/knowledge/documents/text" && method === "POST") {
      const body = request.postDataJSON() as { title: string; text: string };
      const created = doc({ id: `doc-text-${++counter}`, title: body.title, source_type: "text", filename: null, status: "ready" });
      state.documents.unshift(created);
      return json(route, created, 201);
    }

    if (path === "/knowledge/search" && method === "POST") {
      const body = request.postDataJSON() as { query: string };
      return json(route, {
        semantic: true,
        hits: [
          {
            document_id: HANDBOOK_ID,
            document_title: "Employee handbook",
            chunk_id: "c-quick",
            location: "Page 3",
            snippet: `Refunds and ${body.query}`,
            score: 0.03,
            match: "both",
          },
        ],
      });
    }

    if (path === "/knowledge/ask" && method === "POST") {
      const body = request.postDataJSON() as { question: string; document_ids?: string[] };
      state.asks.push(body);
      state.history.unshift({ id: `h${state.history.length + 1}`, query: body.question, kind: "ask", created_at: NOW });
      if (body.question.toLowerCase().includes("weather")) {
        const empty: AskResult = {
          grounded: false,
          sources: [],
          answer: "I couldn't find anything about that in your documents.",
        };
        return json(route, empty);
      }
      const answer: AskResult = {
        grounded: true,
        answer: "Refunds are issued **within 14 days** of purchase [1]. Annual plans are refunded pro rata [2].",
        sources: [
          {
            n: 1,
            document_id: HANDBOOK_ID,
            document_title: "Employee handbook",
            chunk_id: "c1",
            location: "Page 3",
            snippet: "Refunds are issued within 14 days of purchase.",
            score: 0.04,
            match: "both",
          },
          {
            n: 2,
            document_id: HANDBOOK_ID,
            document_title: "Employee handbook",
            chunk_id: "c2",
            location: "Page 4",
            snippet: "Annual plans are refunded pro rata for unused months.",
            score: 0.03,
            match: "semantic",
          },
        ],
      };
      return json(route, answer);
    }

    const match = path.match(/^\/knowledge\/documents\/([^/]+)(\/download)?$/);
    const item = match ? state.documents.find((d) => d.id === match[1]) : undefined;
    if (!match || !item) return json(route, { code: "document_not_found", detail: "Not found" }, 404);
    if (match[2]) {
      return route.fulfill({
        status: 200,
        contentType: "application/pdf",
        headers: { "content-disposition": `attachment; filename="${item.filename ?? "document"}"` },
        body: "%PDF-1.4 mock",
      });
    }
    if (method === "GET") {
      advance();
      return json(route, detail(item));
    }
    if (method === "PATCH") {
      const body = request.postDataJSON() as Partial<KnowledgeDocument>;
      state.patches.push({ id: item.id, body: body as Record<string, unknown> });
      Object.assign(item, body);
      if (body.ai_allowed === false) item.semantic = false;
      if (body.ai_allowed === true) item.semantic = true;
      return json(route, item);
    }
    if (method === "DELETE") {
      state.documents = state.documents.filter((d) => d !== item);
      return route.fulfill({ status: 204 });
    }
    return json(route, { code: "not_found" }, 404);
  });

  await page.route(`**/api/v1${WS}/search**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(`/api/v1${WS}`, "");
    if (path === "/search/history") {
      if (request.method() === "DELETE") {
        state.history = [];
        return route.fulfill({ status: 204 });
      }
      return json(route, state.history);
    }
    state.searches.push(url.searchParams);
    const q = url.searchParams.get("q") ?? "";
    const results: UniversalResults = {
      query: q,
      knowledge: [
        {
          document_id: HANDBOOK_ID,
          document_title: "Employee handbook",
          chunk_id: "c1",
          location: "Page 3",
          snippet: `Our ${q} applies to all <b>customers</b> <script>alert(1)</script>`,
          score: 0.04,
          match: "keyword",
        },
      ],
      conversations: [{ id: "conv-1", title: `Question about ${q}`, snippet: `We discussed the ${q} last week.`, updated_at: NOW }],
      agents: [{ id: "agent-1", name: "Policy helper", description: `Answers ${q} questions.` }],
      workflows: [{ id: "wf-1", name: `Weekly ${q} report`, description: null, enabled: true }],
      tools: [{ id: "tool-1", qualified_name: "test_tools__create_issue", title: "Create issue", source: "Test Tools" }],
    };
    if (url.searchParams.get("apps") === "true") {
      results.apps = [
        {
          app: "Gmail",
          status: "ok",
          error: null,
          items: [{ title: `Re: ${q}`, snippet: "Thanks for the update", url: "https://mail.google.com/mail/u/0/#all/abc", date: NOW }],
        },
        { app: "Google Drive", status: "not_connected", error: null, items: [] },
      ];
    }
    return json(route, results);
  });

  await page.route(`**/api/v1${WS}/mcp/tools`, (route) =>
    json(route, [{ id: "tool-1", server_id: "0190e0e0-0000-7000-8000-0000000000aa", name: "create_issue" }]),
  );

  return state;
}
