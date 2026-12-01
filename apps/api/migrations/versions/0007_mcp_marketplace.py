"""MCP Marketplace: platform-wide catalogue of public MCP servers, seeded with curated listings.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-01 14:08:22.487951
"""

import json
import os
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '0007'
down_revision: str | None = '0006'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_ROLE = os.environ.get("DB_APP_ROLE", "omnidesk_app")

# Curated listings. Every URL was checked live through OmniDesk's gateway on 2026-12-01; the
# verification columns start "unverified" and are filled by `omnidesk.cli verify-marketplace` /
# the admin "Verify now" action, so the catalogue only ever shows what OmniDesk itself observed.
CURATED = [
    ("deepwiki", "DeepWiki", "Cognition", "docs", ["docs", "github"], "https://mcp.deepwiki.com/mcp", "none",
     "Ask questions about the documentation of public GitHub repositories and read their generated wikis.",
     None, "https://docs.devin.ai/work-with-devin/deepwiki-mcp"),
    ("context7", "Context7", "Upstash", "developer", ["docs", "libraries"], "https://mcp.context7.com/mcp", "none",
     "Up-to-date, version-specific documentation and code examples for popular libraries and frameworks.",
     None, "https://github.com/upstash/context7"),
    ("microsoft-learn", "Microsoft Learn", "Microsoft", "docs", ["docs", "azure", "microsoft"],
     "https://learn.microsoft.com/api/mcp", "none",
     "Search and read official Microsoft documentation and code samples (Azure, .NET, Microsoft 365 and more).",
     None, "https://learn.microsoft.com/training/support/mcp"),
    ("aws-knowledge", "AWS Knowledge", "Amazon Web Services", "docs", ["docs", "aws", "cloud"],
     "https://knowledge-mcp.global.api.aws", "none",
     "Search and read AWS documentation, regional availability of services and best-practice guidance.",
     None, "https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server"),
    ("cloudflare-docs", "Cloudflare Docs", "Cloudflare", "docs", ["docs", "cloudflare"],
     "https://docs.mcp.cloudflare.com/mcp", "none", "Search Cloudflare's developer documentation.",
     None, "https://github.com/cloudflare/mcp-server-cloudflare"),
    ("hugging-face", "Hugging Face", "Hugging Face", "data", ["ai", "models", "datasets"],
     "https://huggingface.co/mcp", "none",
     "Search models, datasets and Spaces on the Hugging Face Hub and read their details.",
     None, "https://huggingface.co/settings/mcp"),
    ("gitmcp", "GitMCP", "GitMCP", "developer", ["docs", "github", "code"], "https://gitmcp.io/docs", "none",
     "Fetch and search documentation and code from any public GitHub repository.",
     None, "https://gitmcp.io"),
    ("exa-search", "Exa Search", "Exa", "search", ["web search"], "https://mcp.exa.ai/mcp", "none",
     "Web search and page fetching designed for AI (free tier with rate limits).",
     None, "https://docs.exa.ai/reference/exa-mcp"),
    ("astro-docs", "Astro Docs", "Astro", "docs", ["docs", "web"], "https://mcp.docs.astro.build/mcp", "none",
     "Search the documentation of the Astro web framework.", None, "https://docs.astro.build/en/guides/build-with-ai/"),
    ("github", "GitHub", "GitHub", "developer", ["code", "issues", "pull requests"],
     "https://api.githubcopilot.com/mcp/", "bearer",
     "Repositories, issues, pull requests, Actions and code search through GitHub's official remote MCP server.",
     "Create a fine-grained personal access token at https://github.com/settings/personal-access-tokens with "
     "only the repository permissions you want OmniDesk to use, then paste it here.",
     "https://github.com/github/github-mcp-server"),
    ("stripe", "Stripe", "Stripe", "business", ["payments", "billing"], "https://mcp.stripe.com", "bearer",
     "Customers, payments, invoices and subscriptions, plus Stripe's knowledge base.",
     "Create a restricted API key (rk_…) at https://dashboard.stripe.com/apikeys with only the permissions you "
     "need, then paste it here. Avoid using your secret key.", "https://docs.stripe.com/mcp"),
    ("linear", "Linear", "Linear", "productivity", ["issues", "projects"], "https://mcp.linear.app/mcp", "oauth",
     "Issues, projects and cycles in Linear.", "Linear's MCP server requires OAuth sign-in, which OmniDesk "
     "doesn't support for MCP servers yet.", "https://linear.app/docs/mcp"),
    ("notion", "Notion", "Notion", "productivity", ["docs", "wiki"], "https://mcp.notion.com/mcp", "oauth",
     "Search and edit pages and databases in Notion.", "Notion's MCP server requires OAuth sign-in, which "
     "OmniDesk doesn't support for MCP servers yet.", "https://developers.notion.com/docs/mcp"),
    ("sentry", "Sentry", "Sentry", "developer", ["errors", "monitoring"], "https://mcp.sentry.dev/mcp", "oauth",
     "Issues, errors and releases from Sentry.", "Sentry's MCP server requires OAuth sign-in, which OmniDesk "
     "doesn't support for MCP servers yet.", "https://docs.sentry.io/product/sentry-mcp/"),
    ("atlassian", "Atlassian (Jira & Confluence)", "Atlassian", "productivity", ["jira", "confluence"],
     "https://mcp.atlassian.com/v1/sse", "oauth", "Jira issues and Confluence pages.",
     "Atlassian's MCP server requires OAuth sign-in, which OmniDesk doesn't support for MCP servers yet.",
     "https://www.atlassian.com/platform/remote-mcp-server"),
]


def upgrade() -> None:
    # ### commands auto generated by Alembic - please adjust! ###
    op.create_table('marketplace_listings',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('slug', sa.String(length=60), nullable=False),
    sa.Column('name', sa.String(length=80), nullable=False),
    sa.Column('publisher', sa.String(length=80), nullable=False),
    sa.Column('description', sa.String(length=600), nullable=False),
    sa.Column('category', sa.String(length=20), nullable=False),
    sa.Column('tags', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('url', sa.String(length=2048), nullable=False),
    sa.Column('transport', sa.String(length=20), nullable=False),
    sa.Column('auth_type', sa.String(length=16), nullable=False),
    sa.Column('auth_header_name', sa.String(length=64), nullable=True),
    sa.Column('auth_help', sa.Text(), nullable=True),
    sa.Column('docs_url', sa.String(length=2048), nullable=True),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('published', sa.Boolean(), nullable=False),
    sa.Column('verification_status', sa.String(length=16), nullable=False),
    sa.Column('verified_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('verified_tools', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('server_info', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column('protocol_version', sa.String(length=32), nullable=True),
    sa.Column('last_error', sa.Text(), nullable=True),
    sa.Column('created_by', sa.UUID(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("auth_type IN ('none','bearer','api_key','oauth')", name=op.f('ck_marketplace_listings_auth_type')),
    sa.CheckConstraint("category IN ('developer','docs','search','data','productivity','business','other')", name=op.f('ck_marketplace_listings_category')),
    sa.CheckConstraint("source IN ('curated','admin')", name=op.f('ck_marketplace_listings_source')),
    sa.CheckConstraint("transport IN ('streamable_http','sse')", name=op.f('ck_marketplace_listings_transport')),
    sa.CheckConstraint("verification_status IN ('verified','auth_required','failed','unverified')", name=op.f('ck_marketplace_listings_verification_status')),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], name=op.f('fk_marketplace_listings_created_by_users'), ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_marketplace_listings')),
    sa.UniqueConstraint('slug', name=op.f('uq_marketplace_listings_slug'))
    )
    # ### end Alembic commands ###
    has_role = op.get_bind().execute(
        sa.text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": APP_ROLE}).scalar()
    if has_role:
        op.execute(f'GRANT SELECT, INSERT, UPDATE, DELETE ON marketplace_listings TO "{APP_ROLE}"')
    for slug, name, publisher, category, tags, url, auth, description, auth_help, docs in CURATED:
        op.get_bind().execute(sa.text(
            "INSERT INTO marketplace_listings (id, slug, name, publisher, description, category, tags, url, "
            "transport, auth_type, auth_header_name, auth_help, docs_url, source, published, verification_status, "
            "verified_tools) VALUES (gen_random_uuid(), :slug, :name, :publisher, :description, :category, "
            "CAST(:tags AS jsonb), :url, :transport, :auth, NULL, :auth_help, :docs, 'curated', true, 'unverified', "
            "'[]'::jsonb) ON CONFLICT (slug) DO NOTHING"),
            {"slug": slug, "name": name, "publisher": publisher, "description": description, "category": category,
             "tags": json.dumps(tags), "url": url, "transport": "sse" if url.endswith("/sse") else "streamable_http",
             "auth": auth, "auth_help": auth_help, "docs": docs})


def downgrade() -> None:
    # ### commands auto generated by Alembic - please adjust! ###
    op.drop_table('marketplace_listings')
    # ### end Alembic commands ###
