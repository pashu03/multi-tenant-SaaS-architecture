export const siteConfig = {
  name: "OmniDesk AI",
  tagline: "Connect Anything. Control Everything. One Intelligent Workspace.",
  description:
    "OmniDesk AI is an AI-powered personal operating system: connect your apps, APIs and MCP servers to one secure, multi-tenant workspace and control them with deterministic permissions and human approval.",
  url: process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  docsUrl: process.env.NEXT_PUBLIC_DOCS_URL ?? "/api/docs",
};

/** Server-side base URL of the API (used by server components such as landing pricing). */
export const API_INTERNAL_URL = (process.env.API_INTERNAL_URL ?? "http://localhost:8000").replace(/\/$/, "");
