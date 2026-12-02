# Security model

Security is enforced deterministically by the backend. Each control below links to the code that
implements it and the test that verifies it.

## Threat model (summary)

| Threat | Mitigation | Code | Verified by |
|---|---|---|---|
| Cross-tenant data access | Membership check on every tenant route (404 on miss), plus PostgreSQL RLS under a non-owner role without BYPASSRLS | `api/deps.py`, migration `0002` | `test_tenant_isolation.py` |
| Session theft via XSS | Tokens in HttpOnly cookies; short-lived access JWT (15 min); CSP on API responses | `api/cookies.py`, `main.py` | `test_auth.py` |
| CSRF | SameSite=Lax cookies + double-submit `X-CSRF-Token` on all cookie-authenticated mutations | `api/deps.py` | `test_csrf_required_for_cookie_authenticated_mutations` |
| Refresh-token theft | Rotation on every use; replay of a stale token revokes the whole session | `services/auth.py` | `test_refresh_rotation_and_reuse_detection` |
| Credential stuffing / brute force | argon2id; per-IP and per-email rate limits; timing-equalised failures; identical errors for unknown users | `core/security.py`, `routes/auth.py` | `test_invalid_login_does_not_reveal_accounts` |
| Account enumeration | `forgot-password` and `resend-verification` always return 202 | `routes/auth.py` | `test_auth.py` |
| Privilege escalation | Code-defined role→permission map; admins cannot touch owners or grant ownership; last owner protected | `tenancy.py`, `routes/workspaces.py` | `test_invitation_flow_and_roles` |
| Invitation hijack | Single-use hashed tokens; accepting requires the invited, verified email | `routes/workspaces.py` | `test_invitation_email_must_match` |
| Secret disclosure | Envelope encryption (AES-256-GCM); ciphertext bound to workspace + record via AAD; write-only API fields; secret-key log redaction | `core/crypto.py`, `services/secrets.py` | `test_envelope_encryption_roundtrip_and_binding`, `test_credentials_never_returned` |
| Audit tampering | Runtime role has INSERT/SELECT only on `audit_logs` | migration `0002` | `test_audit_log_is_append_only_for_runtime_role` |
| OAuth login CSRF / code interception | `state` + PKCE S256 + OIDC `nonce` in a signed 10-minute cookie; open-redirect-safe `redirect_to`; link only verified emails | `services/oauth.py`, `routes/auth.py` | partial (provider-not-configured path); live provider flow requires credentials |

## MCP-specific controls

| Risk | Control |
|---|---|
| **SSRF** to internal networks or cloud metadata | `EgressPolicy`: https only; no userinfo, internal TLDs or numeric hosts; every DNS answer must be public; metadata IPs and hosts **always** blocked, even with dev flags |
| **DNS rebinding** | `GuardedTransport` resolves and validates at connect time, then dials the validated IP with the original Host header and TLS SNI (certificate verified against the real hostname) |
| **Redirects** | Client redirect following is off; the SDK only follows same-origin redirects; every hop re-enters the guarded transport |
| **Credential forwarding** | Credentials are attached only to the configured server URL; cross-origin redirects are refused; reserved headers (`Authorization`, `Cookie`, `Host`, `Proxy-*`, `X-Forwarded-*`, `Mcp-Session-Id`, …) cannot be set as custom headers |
| **Tool poisoning / rug pull** | New tools are disabled by default; the canonical definition is hashed; any change to an approved tool disables it until an admin reviews the stored previous-vs-current diff; executions pin the definition hash at request time and refuse to run if it changed before approval |
| **Malicious tool output / prompt injection** | Output is treated as untrusted data: size-capped, binary stripped, never interpreted by the gateway, rendered escaped in the UI. Output that violates the declared `outputSchema` fails the execution |
| **Invalid or malicious tool input** | Arguments are validated against the tool's JSON Schema (Draft 2020-12) server-side before any call; size cap 64 KB; tool schemas are validated at discovery |
| **Consequential actions** | Non-read-only tools default to `require_approval`; approval needs `mcp.approve`, is row-locked and idempotent; the policy is re-evaluated at run time |
| **Resource exhaustion** | Per-server timeouts (max 120 s), per-workspace rate limits and concurrency caps, daily plan quota, circuit breaker, bounded discovery (500 tools, 20 pages) |
| **Arbitrary command execution** | stdio transports are not accepted server-side; no user configuration can spawn processes |

## Operational requirements (production)

* `APP_ENV=production` refuses to start unless `COOKIE_SECURE=true`, `APP_BASE_URL` is https, and
  both `MCP_ALLOW_*` development flags are false.
* Run the API with a database role **without** `BYPASSRLS` that does not own the tables.
  `python -m omnidesk.cli check-config` warns otherwise.
* Terminate TLS at the proxy and enable HSTS. The API sets HSTS when `COOKIE_SECURE=true`.
* Rotate `SECRET_ENCRYPTION_KEYS` by prepending a new key, running
  `python -m omnidesk.cli rotate-secrets`, then removing the old key.
* Rotate `JWT_SECRET` to invalidate all access tokens; refresh tokens are unaffected (DB-backed).
* Dependency audits (`pip-audit`, `npm audit`) and secret scanning (gitleaks) run in CI.

## Platform administrators

`is_platform_admin` grants no tenant data access. The Super Admin panel shows aggregate metrics and
workspace/user metadata only. A workspace's diagnostics (integration health and error codes, never
content) need a support-access grant that a workspace **owner** approved; it expires on its own (1–72 h),
can be revoked, and every request, decision and view is in that workspace's audit log. See [ADMIN.md](ADMIN.md).

## Phase 7–8 hardening

* **Billing:** Stripe webhooks are authenticated by HMAC-SHA256 with a 5-minute tolerance and processed
  once per event id. Plans change only from verified Stripe data or an audited admin assignment. Card
  data never touches OmniDesk (hosted Checkout and Portal).
* **Enterprise SSO:**
  * DNS-verified domains, and each domain belongs to one workspace, so an identity provider can't
    take over accounts on domains it doesn't control.
  * OIDC with PKCE and ID-token validation (JWKS signature, issuer, audience, expiry, nonce). The
    asserted email must be on a verified domain.
  * Provider URLs go through the SSRF egress policy, and the client secret is stored with envelope
    encryption.
  * Enforcement keeps owners as break-glass.
* **Suspension:** suspending an account revokes every session at once.
* **API headers:** CSP `default-src 'none'`, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy,
  Permissions-Policy, COOP and CORP; HSTS when cookies are secure.
* **Request IDs:** a client-supplied `X-Request-ID` is accepted only if it is 8–64 safe characters.
  Anything else is replaced, so ids can't be used to inject into logs.
* **`/metrics`:** requires a bearer token in production.
* **Retention:** a purge job minimises old tool arguments/results and removes expired sessions,
  tokens, invitations and old notifications ([OPERATIONS.md](OPERATIONS.md#data-retention)).
* **Dependencies (2026-12-01):** `pip-audit` found no known vulnerabilities. `npm audit` flagged a
  critical `cross-spawn` advisory, fixed by upgrading to 7.1.2; it now reports 0.

## Known gaps (tracked in the roadmap)

* MCP OAuth 2.1 authorization (protected-resource metadata, dynamic client registration) is not yet
  implemented; servers needing OAuth can't be connected yet.
* Login and refresh rate limits use the in-memory limiter when `REDIS_URL` is unset (dev only).
* Malware scanning for uploads (ClamAV) is not implemented; uploads are type-checked by content, size-
  and zip-bomb-limited, and never executed.
* No third-party penetration test has been performed yet. Before a public launch, commission one (OWASP
  ASVS Level 2 scope: auth/session, multi-tenancy/RLS, MCP gateway SSRF and tool policy, SSO, billing
  webhooks, file uploads) and fix findings before going live.
* SAML and SCIM are not supported (OIDC SSO only).
* The live Google/GitHub OAuth exchange is untested without real client credentials; the
  state, PKCE and redirect handling is unit-level only.
