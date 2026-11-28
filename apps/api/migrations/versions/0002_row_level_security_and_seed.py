"""Row-level security policies, runtime-role grants and the default (configurable) plan catalogue.

Tenant context is provided per transaction by the application:
    set_config('app.user_id', <uuid>, true), set_config('app.workspace_id', <uuid>, true)

Policies (enforced for the runtime role, which neither owns the tables nor has BYPASSRLS):
* tenant tables: rows are visible/writable only when workspace_id = app_current_workspace()
* workspaces / workspace_members: additionally visible for workspaces the current user belongs to
  (needed to list a user's workspaces before one is selected)
* audit_logs: append-only for the runtime role; user-level events (workspace_id IS NULL) are visible
  only to the acting user

Revision ID: 0002
Revises: 0001
"""

import json
import os
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_ROLE = os.environ.get("DB_APP_ROLE", "omnidesk_app")

TENANT_TABLES = ("invitations", "secrets", "subscriptions", "mcp_servers", "mcp_tools", "mcp_executions")

# Read-write for the runtime role (RLS still applies).
RW_TABLES = ("users", "user_sessions", "email_tokens", "oauth_accounts", "workspaces", "workspace_members",
             *TENANT_TABLES)

PLANS = [
    {
        "key": "free", "name": "Free", "sort_order": 0, "price_monthly_cents": 0,
        "description": "For individuals exploring an AI-powered personal workspace.",
        "limits": {"workspaces": 2, "members_per_workspace": 3, "mcp_servers": 2, "connected_apps": 3,
                   "ai_credits_monthly": 100, "workflow_runs_monthly": 100, "tool_executions_daily": 200},
        "features": ["personal_workspace", "basic_dashboard", "custom_mcp_servers"],
    },
    {
        "key": "professional", "name": "Professional", "sort_order": 1, "price_monthly_cents": 1900,
        "description": "For professionals and developers automating their daily work.",
        "limits": {"workspaces": 5, "members_per_workspace": 5, "mcp_servers": 25, "connected_apps": 25,
                   "ai_credits_monthly": 5000, "workflow_runs_monthly": 5000, "tool_executions_daily": 5000},
        "features": ["personal_workspace", "basic_dashboard", "custom_mcp_servers", "advanced_assistant",
                     "custom_agents", "workflow_automation"],
    },
    {
        "key": "business", "name": "Business", "sort_order": 2, "price_monthly_cents": 4900,
        "description": "For teams sharing agents, workflows and integrations.",
        "limits": {"workspaces": 25, "members_per_workspace": 50, "mcp_servers": 100, "connected_apps": 100,
                   "ai_credits_monthly": 25000, "workflow_runs_monthly": 50000, "tool_executions_daily": 50000},
        "features": ["personal_workspace", "basic_dashboard", "custom_mcp_servers", "advanced_assistant",
                     "custom_agents", "workflow_automation", "team_workspaces", "shared_agents",
                     "advanced_permissions", "central_admin"],
    },
    {
        "key": "enterprise", "name": "Enterprise", "sort_order": 3, "price_monthly_cents": None,
        "description": "Custom deployment, enterprise identity and security controls.",
        "limits": {"workspaces": None, "members_per_workspace": None, "mcp_servers": None, "connected_apps": None,
                   "ai_credits_monthly": None, "workflow_runs_monthly": None, "tool_executions_daily": None},
        "features": ["personal_workspace", "basic_dashboard", "custom_mcp_servers", "advanced_assistant",
                     "custom_agents", "workflow_automation", "team_workspaces", "shared_agents",
                     "advanced_permissions", "central_admin", "sso", "advanced_audit", "custom_integrations",
                     "security_policies", "dedicated_support"],
    },
]


def _role_exists() -> bool:
    bind = op.get_bind()
    return bool(bind.execute(sa.text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": APP_ROLE}).scalar())


def upgrade() -> None:
    op.execute("""
        CREATE OR REPLACE FUNCTION app_current_workspace() RETURNS uuid
        LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
    """)
    op.execute("""
        CREATE OR REPLACE FUNCTION app_current_user() RETURNS uuid
        LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
    """)
    # SECURITY DEFINER: runs as the owner, so policies on workspace_members can use it without recursion.
    op.execute("""
        CREATE OR REPLACE FUNCTION app_user_workspace_ids() RETURNS SETOF uuid
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
            SELECT workspace_id FROM workspace_members WHERE user_id = app_current_user()
        $$;
    """)
    op.execute("REVOKE ALL ON FUNCTION app_user_workspace_ids() FROM PUBLIC")

    for table in TENANT_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_isolation ON {table}
            USING (workspace_id = app_current_workspace())
            WITH CHECK (workspace_id = app_current_workspace())
        """)

    op.execute("ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY workspaces_select ON workspaces FOR SELECT
        USING (id = app_current_workspace() OR id IN (SELECT app_user_workspace_ids()))
    """)
    op.execute("""
        CREATE POLICY workspaces_insert ON workspaces FOR INSERT
        WITH CHECK (created_by = app_current_user() AND id = app_current_workspace())
    """)
    op.execute("""
        CREATE POLICY workspaces_modify ON workspaces FOR UPDATE
        USING (id = app_current_workspace()) WITH CHECK (id = app_current_workspace())
    """)
    op.execute("CREATE POLICY workspaces_delete ON workspaces FOR DELETE USING (id = app_current_workspace())")

    op.execute("ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY members_select ON workspace_members FOR SELECT
        USING (workspace_id = app_current_workspace() OR user_id = app_current_user()
               OR workspace_id IN (SELECT app_user_workspace_ids()))
    """)
    op.execute("""
        CREATE POLICY members_write ON workspace_members FOR ALL
        USING (workspace_id = app_current_workspace()) WITH CHECK (workspace_id = app_current_workspace())
    """)

    op.execute("ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY")
    op.execute("""
        CREATE POLICY audit_select ON audit_logs FOR SELECT
        USING (workspace_id = app_current_workspace()
               OR (workspace_id IS NULL AND actor_user_id = app_current_user()))
    """)
    op.execute("""
        CREATE POLICY audit_insert ON audit_logs FOR INSERT
        WITH CHECK (workspace_id IS NULL OR workspace_id = app_current_workspace())
    """)

    if _role_exists():
        op.execute(f'GRANT SELECT, INSERT, UPDATE, DELETE ON {", ".join(RW_TABLES)} TO "{APP_ROLE}"')
        op.execute(f'GRANT SELECT, INSERT ON audit_logs TO "{APP_ROLE}"')
        op.execute(f'GRANT SELECT ON plans TO "{APP_ROLE}"')
        op.execute(f'GRANT EXECUTE ON FUNCTION app_user_workspace_ids() TO "{APP_ROLE}"')

    for plan in PLANS:
        op.get_bind().execute(
            sa.text(
                "INSERT INTO plans (key, name, description, price_monthly_cents, limits, features, sort_order) "
                "VALUES (:key, :name, :description, :price, CAST(:limits AS jsonb), CAST(:features AS jsonb), "
                ":sort_order) ON CONFLICT (key) DO NOTHING"
            ),
            {"key": plan["key"], "name": plan["name"], "description": plan["description"],
             "price": plan["price_monthly_cents"], "limits": json.dumps(plan["limits"]),
             "features": json.dumps(plan["features"]), "sort_order": plan["sort_order"]},
        )


def downgrade() -> None:
    for table in (*TENANT_TABLES, "workspaces", "workspace_members", "audit_logs"):
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
    for table, policy in [*((t, "tenant_isolation") for t in TENANT_TABLES),
                          ("workspaces", "workspaces_select"), ("workspaces", "workspaces_insert"),
                          ("workspaces", "workspaces_modify"), ("workspaces", "workspaces_delete"),
                          ("workspace_members", "members_select"), ("workspace_members", "members_write"),
                          ("audit_logs", "audit_select"), ("audit_logs", "audit_insert")]:
        op.execute(f"DROP POLICY IF EXISTS {policy} ON {table}")
    op.execute("DROP FUNCTION IF EXISTS app_user_workspace_ids()")
    op.execute("DROP FUNCTION IF EXISTS app_current_user()")
    op.execute("DROP FUNCTION IF EXISTS app_current_workspace()")
    op.execute("DELETE FROM plans WHERE key IN ('free','professional','business','enterprise')")
