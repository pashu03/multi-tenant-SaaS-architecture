"""Integration marketplace catalogue. Statuses are deliberately conservative and truthful:
only what is implemented and verified is marked `available`."""

from __future__ import annotations

from omnidesk.integrations.base import ConnectorDefinition as D

P3 = "Native connector planned for Phase 3. Available today through a compatible MCP server."
LATER = "Planned after the core connectors. Available today through a compatible MCP server."
REVIEW = "Requires provider partner approval for the needed API scopes."

CATALOG: tuple[D, ...] = (
    # Custom — available now
    D("custom_mcp", "Custom MCP server", "Connect any remote MCP server over Streamable HTTP or SSE.", "custom",
      "mcp", ("tools", "resources", "prompts"), "available", None,
      "https://modelcontextprotocol.io/specification", "mcp"),
    D("rest_api", "REST API", "Call any REST API with a configurable HTTP node.", "custom", "api_key",
      ("http_requests",), "in_development", "Planned with the workflow engine (Phase 5)."),
    D("graphql_api", "GraphQL API", "Query GraphQL endpoints with typed operations.", "custom", "api_key",
      ("queries", "mutations"), "in_development", "Planned with the workflow engine (Phase 5)."),
    D("webhooks", "Webhooks", "Trigger workflows from signed inbound webhooks.", "custom", "webhook",
      ("triggers",), "in_development", "Planned with the workflow engine (Phase 5)."),
    # Communication
    D("gmail", "Gmail", "Read, search, draft and send email.", "communication", "oauth2",
      ("read_email", "search", "drafts", "send"), "in_development", P3,
      "https://developers.google.com/gmail/api"),
    D("outlook", "Outlook", "Microsoft 365 mail via Microsoft Graph.", "communication", "oauth2",
      ("read_email", "search", "send"), "in_development", LATER, "https://learn.microsoft.com/graph/"),
    D("slack", "Slack", "Read channels, post messages and react.", "communication", "oauth2",
      ("channels", "messages"), "in_development", LATER, "https://api.slack.com/"),
    D("teams", "Microsoft Teams", "Chats and channel messages via Microsoft Graph.", "communication", "oauth2",
      ("channels", "messages"), "in_development", LATER),
    D("discord", "Discord", "Bot-based channel messaging.", "communication", "oauth2", ("messages",),
      "in_development", LATER),
    D("telegram", "Telegram", "Bot API messaging.", "communication", "api_key", ("messages",), "in_development",
      LATER),
    # Developer
    D("github", "GitHub", "Repositories, issues, pull requests and activity.", "developer", "oauth2",
      ("repositories", "issues", "pull_requests", "activity"), "in_development", P3, "https://docs.github.com/rest"),
    D("gitlab", "GitLab", "Projects, issues and merge requests.", "developer", "oauth2",
      ("projects", "issues", "merge_requests"), "in_development", LATER),
    D("bitbucket", "Bitbucket", "Repositories and pull requests.", "developer", "oauth2",
      ("repositories", "pull_requests"), "in_development", LATER),
    D("jira", "Jira", "Issues, sprints and projects.", "developer", "oauth2", ("issues", "projects"),
      "in_development", LATER),
    D("linear", "Linear", "Issues, cycles and projects.", "developer", "oauth2", ("issues", "projects"),
      "in_development", LATER),
    D("sentry", "Sentry", "Errors and releases.", "developer", "api_key", ("issues", "events"), "in_development",
      LATER),
    D("jenkins", "Jenkins", "Jobs and builds.", "developer", "api_key", ("jobs", "builds"), "in_development", LATER),
    # Productivity
    D("google_calendar", "Google Calendar", "Events, availability and invitations.", "productivity", "oauth2",
      ("events", "availability", "create_event"), "in_development", P3,
      "https://developers.google.com/calendar/api"),
    D("google_drive", "Google Drive", "Search and read files.", "productivity", "oauth2", ("files", "search"),
      "in_development", LATER),
    D("google_docs", "Google Docs", "Read and create documents.", "productivity", "oauth2", ("documents",),
      "in_development", LATER),
    D("google_sheets", "Google Sheets", "Read and update spreadsheets.", "productivity", "oauth2", ("sheets",),
      "in_development", LATER),
    D("notion", "Notion", "Pages and databases.", "productivity", "oauth2", ("pages", "databases"),
      "in_development", LATER),
    D("trello", "Trello", "Boards and cards.", "productivity", "oauth2", ("boards", "cards"), "in_development", LATER),
    D("asana", "Asana", "Tasks and projects.", "productivity", "oauth2", ("tasks", "projects"), "in_development",
      LATER),
    D("microsoft_365", "Microsoft 365", "Files, calendar and mail via Microsoft Graph.", "productivity", "oauth2",
      ("files", "calendar", "mail"), "in_development", LATER),
    # Marketing & networking
    D("linkedin", "LinkedIn", "Share posts to your own profile (Share on LinkedIn).", "marketing", "oauth2",
      ("share_post",), "requires_approval",
      "Posting uses LinkedIn's member share API; reading feeds/connections is not offered by LinkedIn's public API."),
    D("google_analytics", "Google Analytics", "GA4 reports.", "marketing", "oauth2", ("reports",), "in_development",
      LATER),
    D("hubspot", "HubSpot", "Contacts, deals and companies.", "marketing", "oauth2", ("contacts", "deals"),
      "in_development", LATER),
    D("mailchimp", "Mailchimp", "Audiences and campaigns.", "marketing", "oauth2", ("audiences", "campaigns"),
      "in_development", LATER),
    # Data & infrastructure
    D("postgresql", "PostgreSQL", "Read-only queries against your database.", "data", "connection_string",
      ("query",), "in_development", "Planned with read-only, network-restricted connections."),
    D("mysql", "MySQL", "Read-only queries.", "data", "connection_string", ("query",), "in_development", LATER),
    D("mongodb", "MongoDB", "Read-only queries.", "data", "connection_string", ("query",), "in_development", LATER),
    D("redis", "Redis", "Inspect keys.", "data", "connection_string", ("read",), "in_development", LATER),
    D("supabase", "Supabase", "Database and storage.", "data", "api_key", ("query", "storage"), "in_development",
      LATER),
    D("firebase", "Firebase", "Firestore and auth.", "data", "api_key", ("firestore",), "in_development", LATER),
    D("aws", "AWS", "Selected read-only service APIs.", "data", "api_key", ("read",), "in_development", LATER),
    D("docker", "Docker", "Containers on a remote host.", "data", "api_key", ("containers",), "unsupported",
      "Requires the local desktop bridge (future module); server-side host access is not allowed."),
    # Business & finance
    D("stripe", "Stripe", "Customers, invoices and payments (read).", "business", "api_key",
      ("customers", "invoices", "payments"), "in_development", LATER),
    D("salesforce", "Salesforce", "Accounts, contacts and opportunities.", "business", "oauth2",
      ("accounts", "opportunities"), "requires_approval", REVIEW),
    D("zoho_crm", "Zoho CRM", "Leads and deals.", "business", "oauth2", ("leads", "deals"), "in_development", LATER),
    D("shopify", "Shopify", "Orders and products.", "business", "oauth2", ("orders", "products"), "in_development",
      LATER),
)
