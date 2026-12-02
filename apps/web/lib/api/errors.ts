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
  // Knowledge Base & search
  file_too_large: "That file is too large. The limit is 20 MB.",
  unsupported_file: "That file type isn't supported. Use PDF, Word (.docx), Excel (.xlsx), CSV, Markdown or text.",
  document_not_found: "This document no longer exists or isn't shared with you.",
  assistant_not_configured: "No AI provider is configured on this server, so answers can't be generated.",
  ai_credit_limit: "This workspace has used all of its AI credits for this month.",
  // Memory, tasks & calendar
  sensitive_content: "Memories can't contain passwords, keys or other secrets.",
  invalid_assignee: "The assignee must be a member of this workspace.",
  // Billing
  billing_disabled: "Online payments aren't configured on this server, so plans can't be bought or changed here.",
  stripe_error: "Stripe couldn't complete the request. Please try again in a moment.",
  contact_sales: "The Enterprise plan is arranged with the OmniDesk team, not bought online.",
  plan_free: "To move to the Free plan, cancel your subscription instead.",
  already_on_plan: "This workspace is already on that plan.",
  no_billing_account: "This workspace has no billing account yet. Choose a paid plan first.",
  no_subscription: "This workspace has no paid subscription.",
  price_missing: "This plan isn't set up for online payment yet. Ask the OmniDesk operator to run stripe-sync.",
  unknown_plan: "That plan doesn't exist.",
  // Analytics, admin & support access
  invalid_range: "Choose 7, 30 or 90 days.",
  support_access_required: "A workspace owner must approve your support-access request first.",
  grant_exists: "You already have an open or active request for this workspace.",
  owner_only: "Only workspace owners can do this.",
  already_decided: "This request was already decided.",
  self_action: "You can't do that to your own account.",
  target_is_admin: "Remove platform-admin rights before suspending an administrator.",
  stripe_managed: "This workspace pays through Stripe; change the plan there or cancel it first.",
  // Single sign-on
  sso_required: "Your organization requires single sign-on. Continue with SSO instead.",
  sso_not_configured: "Single sign-on isn't set up for this email domain.",
  plan_feature: "Your plan doesn't include this feature.",
  invalid_domain: "Enter a domain like example.com.",
  domain_exists: "This domain is already added.",
  domain_not_verified: "We couldn't find the TXT record yet. DNS changes can take a while to appear — try again shortly.",
  domain_claimed: "Another workspace has already verified this domain.",
  too_many_domains: "A workspace can have up to 20 domains.",
  client_secret_required: "Enter the client secret from your identity provider.",
  issuer_mismatch: "The identity provider's discovery document names a different issuer. Check the issuer URL.",
  discovery_incomplete: "The identity provider's discovery document is missing required endpoints.",
  provider_unreachable: "Couldn't reach the identity provider. Check the issuer URL.",
  provider_error: "The identity provider returned an unexpected response.",
  enforce_needs_domain: "Verify at least one domain and enable SSO before enforcing it.",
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
  "plan_limit",
  "ai_credit_limit",
  "plan_feature",
  "domain_not_verified",
  "provider_unreachable",
  "provider_error",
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
