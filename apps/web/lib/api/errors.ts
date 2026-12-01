import { ApiError, isApiError } from "./client";

/** Human-readable messages for the stable error `code`s in docs/API.md. */
const MESSAGES: Record<string, string> = {
  network_error: "Can't reach the OmniDesk API. Check your connection or try again shortly.",
  server_error: "Something went wrong on our side. Please try again.",
  rate_limited: "Too many attempts. Please wait a moment and try again.",
  csrf_failed: "Your session security token is missing or stale. Refresh the page and try again.",
  not_authenticated: "Your session has ended. Please sign in again.",
  token_expired: "Your session has expired. Please sign in again.",
  forbidden: "You don't have permission to do that.",
  not_found: "We couldn't find what you were looking for.",
  // auth
  invalid_credentials: "That email and password combination is incorrect.",
  email_not_verified: "Please verify your email address before signing in.",
  email_taken: "An account with this email already exists. Try signing in instead.",
  weak_password:
    "Choose a stronger password: 8–128 characters, mixing character types, and not containing your email name.",
  registration_closed: "New registrations are currently closed.",
  invalid_token: "This link is invalid or has expired. Request a new one.",
  provider_not_configured: "That sign-in provider isn't configured on this server.",
  // workspaces & team
  slug_taken: "That URL slug is already in use.",
  personal_workspace: "That isn't available for personal workspaces. Create a team workspace to collaborate.",
  confirmation_mismatch: "The confirmation text doesn't match.",
  workspace_not_found: "This workspace doesn't exist or you're no longer a member.",
  validation_error: "Some fields are invalid. Check the highlighted values.",
  plan_limit: "Your current plan's limit has been reached. Upgrade to add more.",
  already_member: "That person is already a member of this workspace.",
  last_owner: "A workspace needs at least one owner. Transfer ownership first.",
  ownership_transfer_required:
    "You own a team workspace that still has other members. Transfer ownership or remove them before deleting your account.",
  invitation_not_found: "This invitation doesn't exist, was revoked, or has expired.",
  invitation_email_mismatch: "This invitation was sent to a different email address than the one you're signed in with.",
  // MCP
  url_not_allowed:
    "This URL isn't allowed. Use https and a public host — private, loopback, link-local and cloud-metadata addresses are blocked.",
  header_not_allowed: "One of the custom headers isn't allowed (e.g. Host, Cookie, Authorization, Proxy-*, X-Forwarded-*).",
  name_taken: "A server with this name already exists in this workspace.",
  tool_disabled: "This tool is disabled. Enable it before running it.",
  tool_denied: "Workspace policy denies running this tool.",
  tool_unavailable: "The server no longer advertises this tool.",
  tool_changed: "The tool's definition changed. Review and acknowledge the change first.",
  server_disabled: "This server is disconnected. Reconnect it first.",
  circuit_open: "The server failed repeatedly, so calls are paused for a short while.",
  invalid_arguments: "The arguments don't match the tool's input schema.",
  timeout: "The MCP server didn't respond in time.",
  connection_failed: "Couldn't connect to the MCP server.",
  auth_failed: "The MCP server rejected the credentials.",
  tool_error: "The tool reported an error.",
  protocol_error: "The MCP server responded with something that doesn't follow the protocol.",
  concurrency_limited: "Too many tool executions are running in this workspace. Try again shortly.",
  // MCP Marketplace
  listing_not_found: "This marketplace listing no longer exists.",
  not_installable: "This server can't be installed yet.",
  credential_required: "This server needs a token. Paste it to install.",
  already_installed: "This server is already installed in this workspace.",
};

export function messageForCode(code: string | null | undefined, fallback?: string): string {
  if (code && MESSAGES[code]) return MESSAGES[code];
  return fallback ?? "Something went wrong. Please try again.";
}

/**
 * Codes whose meaning depends on the endpoint (e.g. `personal_workspace` is
 * returned both for deleting and for inviting). For these the server's own
 * `detail` is more precise than a generic mapping.
 */
const CONTEXTUAL_CODES = new Set([
  "personal_workspace",
  "plan_limit",
  "confirmation_mismatch",
  "last_owner",
  "workflow_invalid",
  "workflow_disabled",
  "not_active",
  "not_installable",
]);

/** Best message for any thrown value: prefers the code mapping, then the API detail. */
export function errorMessage(error: unknown, fallback?: string): string {
  if (isApiError(error)) {
    if (error.code === "rate_limited" && error.retryAfter) {
      return `Too many attempts. Try again in ${error.retryAfter}s.`;
    }
    if (CONTEXTUAL_CODES.has(error.code) && error.detail) return error.detail;
    if (MESSAGES[error.code]) return MESSAGES[error.code];
    return error.detail || fallback || messageForCode(undefined);
  }
  if (error instanceof Error && error.message) return fallback ?? error.message;
  return fallback ?? messageForCode(undefined);
}

export function hasCode(error: unknown, code: string): error is ApiError {
  return isApiError(error) && error.code === code;
}
