# Database design

PostgreSQL 17 with the `citext` and `vector` (pgvector) extensions. Migrations live in
`apps/api/migrations` (Alembic):

| Revision | Contents |
|---|---|
| `0001` | Phase 1–2 tables, constraints and indexes |
| `0002` | Row-level security policies, runtime-role grants, default plan catalogue |

Conventions: UUIDv7 primary keys, `timestamptz` in UTC, `snake_case`, named constraints
(`pk_`, `fk_`, `uq_`, `ck_`, `ix_`), check constraints for enums, JSONB for open-ended
structures. Pagination is keyset over `(created_at DESC, id DESC)`.

## Entity–relationship diagram (implemented)

```mermaid
erDiagram
  users ||--o{ user_sessions : has
  users ||--o{ email_tokens : has
  users ||--o{ oauth_accounts : links
  users ||--o{ workspace_members : "member of"
  workspaces ||--o{ workspace_members : has
  workspaces ||--o{ invitations : has
  workspaces ||--|| subscriptions : "billed by"
  plans ||--o{ subscriptions : defines
  workspaces ||--o{ audit_logs : records
  workspaces ||--o{ secrets : stores
  workspaces ||--o{ mcp_servers : registers
  mcp_servers ||--o{ mcp_tools : advertises
  mcp_servers |o--o| secrets : "credential / headers"
  mcp_servers |o--o{ mcp_executions : "ran on (SET NULL on delete)"
  mcp_tools |o--o{ mcp_executions : "ran (SET NULL on delete)"
  users |o--o{ mcp_executions : "requested / approved"

  users { uuid id PK
    citext email UK
    text password_hash "argon2id, null for OAuth-only"
    timestamptz email_verified_at
    bool is_platform_admin }
  user_sessions { uuid id PK
    uuid user_id FK
    varchar refresh_token_hash "sha256(secret)"
    int rotation_counter
    timestamptz revoked_at }
  email_tokens { uuid id PK
    varchar purpose "verify_email|reset_password"
    varchar token_hash UK
    timestamptz used_at }
  oauth_accounts { uuid id PK
    varchar provider
    varchar provider_account_id "UK with provider" }
  workspaces { uuid id PK
    citext slug UK
    varchar type "personal|team" }
  workspace_members { uuid workspace_id PK
    uuid user_id PK
    varchar role "owner|admin|member|viewer" }
  invitations { uuid id PK
    citext email "unique pending per workspace"
    varchar token_hash UK
    timestamptz accepted_at }
  plans { varchar key PK
    jsonb limits
    jsonb features
    int price_monthly_cents }
  subscriptions { uuid id PK
    uuid workspace_id UK
    varchar plan_key FK
    varchar stripe_subscription_id UK }
  audit_logs { uuid id PK
    uuid workspace_id "null = account-level"
    varchar action
    jsonb metadata }
  secrets { uuid id PK
    varchar key_id "KEK id"
    bytea wrapped_dek
    bytea ciphertext "AES-256-GCM, AAD-bound" }
  mcp_servers { uuid id PK
    varchar slug "tool namespace, UK per workspace"
    varchar url
    varchar status
    int consecutive_failures
    timestamptz circuit_open_until }
  mcp_tools { uuid id PK
    varchar qualified_name "slug__tool, UK per workspace"
    varchar definition_hash
    jsonb previous_definition
    bool enabled
    varchar policy "allow|require_approval|deny"
    varchar review_state "new|approved|changed" }
  mcp_executions { uuid id PK
    varchar status
    varchar source "manual|assistant|agent|workflow"
    jsonb arguments
    jsonb result "normalised, size-capped"
    varchar tool_definition_hash "pinned at request time" }
```

## Row-level security

| Table | Policy |
|---|---|
| `invitations`, `secrets`, `subscriptions`, `mcp_servers`, `mcp_tools`, `mcp_executions` | `workspace_id = app_current_workspace()` for USING and WITH CHECK |
| `workspaces` | SELECT: current workspace or any workspace the user belongs to. INSERT: `created_by = app_current_user()` and id = context. UPDATE/DELETE: current workspace |
| `workspace_members` | SELECT: current workspace, own rows, or co-member rows (via the `SECURITY DEFINER` helper `app_user_workspace_ids()`, which avoids policy recursion). Writes: current workspace |
| `audit_logs` | SELECT: current workspace, or account-level rows of the acting user. INSERT: current workspace or account-level. **No UPDATE/DELETE grant** (append-only) |
| `users`, `user_sessions`, `email_tokens`, `oauth_accounts` | Identity tables; not tenant-scoped; accessed by user id in application code |
| `plans` | Global catalogue; runtime role has SELECT only |

`tests/test_tenant_isolation.py` verifies these policies directly at the SQL level as the runtime
role.

## Retention

| Data | Retention |
|---|---|
| Workspace deletion | Cascades to all tenant rows, including secrets and execution logs |
| Account deletion | Removes the user, their sole-member workspaces and sessions; executions keep a NULL requester |
| MCP server deletion | Removes tools and credentials; execution history is kept with `server_id = NULL` and the name snapshot |
| Email tokens and sessions | Expired rows are inert; a periodic purge job ships with Phase 8 hardening |

## Planned entities (later phases)

| Phase | Entities |
|---|---|
| 3 | `integration_connections` (connected accounts per workspace and provider, credential refs, scopes, sync cursors), `webhook_subscriptions` |
| 4 | `ai_provider_configs` (BYO keys as secret refs), `model_configs`, `conversations`, `messages`, `approval_requests` (generalised from MCP executions), `usage_records` |
| 5 | `agents`, `agent_versions`, `agent_runs`, `workflows`, `workflow_versions` (nodes and edges as validated JSON), `workflow_runs`, `workflow_run_steps` (with idempotency keys), `schedules` |
| 6 | `knowledge_documents`, `document_chunks` (`vector` embeddings, HNSW index), `memories`, `tasks`, `calendar_events`, `notifications`, `notification_preferences` |
| 7 | `organizations`, `organization_members`, Stripe customer/price mapping, `invoices`, `usage_meters`, `feature_flags`, `announcements`, `support_access_grants` (time-boxed, audited) |

Every planned tenant table follows the same rules: a `workspace_id` column, an RLS policy, and
cascade on workspace deletion.
