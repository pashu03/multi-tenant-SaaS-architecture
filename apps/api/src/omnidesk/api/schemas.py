"""Request/response models — the wire contract documented in docs/API.md."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Generic, Literal, TypeVar
from zoneinfo import available_timezones

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

T = TypeVar("T")

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
PersonName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Password = Annotated[str, StringConstraints(min_length=1, max_length=256)]
Role = Literal["owner", "admin", "member", "viewer"]
InviteRole = Literal["admin", "member", "viewer"]

_TIMEZONES = available_timezones() | {"UTC"}


class Model(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(Model, Generic[T]):  # noqa: UP046 - pydantic generic model
    items: list[T]
    next_cursor: str | None = None


# ---- platform ---------------------------------------------------------------
class OAuthProviderOut(Model):
    id: str
    name: str


class FeaturesOut(Model):
    email_verification_required: bool
    oauth_providers: list[OAuthProviderOut]
    registration_open: bool
    assistant_enabled: bool = False
    email_delivery: Literal["mock", "real"] = "mock"
    mock_inbox_url: str | None = None  # only in mock mode: where caught emails can be read


class ModuleOut(Model):
    key: str
    status: Literal["available", "planned"]
    phase: int | None = None


class MetaOut(Model):
    name: str
    version: str
    environment: str
    features: FeaturesOut
    modules: list[ModuleOut]


class PlanOut(Model):
    key: str
    name: str
    description: str
    price_monthly_cents: int | None
    currency: str
    is_public: bool
    sort_order: int
    limits: dict[str, int | None]
    features: list[str]


# ---- auth & users ---------------------------------------------------------
class UserOut(Model):
    id: uuid.UUID
    email: str
    full_name: str
    avatar_url: str | None
    email_verified: bool
    timezone: str
    locale: str
    is_platform_admin: bool
    has_password: bool
    oauth_providers: list[str]
    created_at: datetime


class RegisterIn(Model):
    email: EmailStr
    password: Password
    full_name: PersonName


class LoginIn(Model):
    email: EmailStr
    password: Password


class TokenIn(Model):
    token: Annotated[str, StringConstraints(min_length=10, max_length=256)]


class EmailIn(Model):
    email: EmailStr


class ResetPasswordIn(TokenIn):
    password: Password


class RegisterOut(Model):
    status: Literal["verification_required", "authenticated"]
    user: UserOut | None = None


class UserEnvelope(Model):
    user: UserOut


class UpdateMeIn(Model):
    full_name: PersonName | None = None
    timezone: str | None = None
    locale: Annotated[str, StringConstraints(pattern=r"^[a-z]{2}(-[A-Z]{2})?$")] | None = None
    avatar_url: Annotated[str, StringConstraints(max_length=1024, pattern=r"^https://")] | None = None

    @field_validator("timezone")
    @classmethod
    def _tz(cls, value: str | None) -> str | None:
        if value is not None and value not in _TIMEZONES:
            raise ValueError("unknown time zone")
        return value


class ChangePasswordIn(Model):
    current_password: Password | None = None
    new_password: Password


class SessionOut(Model):
    id: uuid.UUID
    created_at: datetime
    last_used_at: datetime
    ip_address: str | None
    user_agent: str | None
    current: bool


class DeleteAccountIn(Model):
    confirm: Literal["DELETE"]
    password: Password | None = None


# ---- workspaces -------------------------------------------------------------
class PlanRef(Model):
    key: str
    name: str


class WorkspaceOut(Model):
    id: uuid.UUID
    name: str
    slug: str
    type: Literal["personal", "team"]
    role: Role
    plan: PlanRef
    member_count: int
    created_at: datetime


class WorkspaceDetailOut(WorkspaceOut):
    permissions: list[str]
    limits: dict[str, int | None]
    features: list[str]
    usage: dict[str, int]


class CreateWorkspaceIn(Model):
    name: Name


class UpdateWorkspaceIn(Model):
    name: Name | None = None
    slug: Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=3, max_length=48,
                                           pattern=r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")] | None = None


class DeleteWorkspaceIn(Model):
    confirm: str


class MemberOut(Model):
    user_id: uuid.UUID
    email: str
    full_name: str
    avatar_url: str | None
    role: Role
    joined_at: datetime


class UpdateMemberIn(Model):
    role: Role


class UserRef(Model):
    id: uuid.UUID
    email: str | None = None
    full_name: str | None = None


class InvitationOut(Model):
    id: uuid.UUID
    email: str
    role: InviteRole
    invited_by: UserRef | None
    expires_at: datetime
    created_at: datetime


class CreateInvitationIn(Model):
    email: EmailStr
    role: InviteRole = "member"


class InvitationPreviewOut(Model):
    workspace_name: str
    inviter_name: str | None
    email: str
    role: InviteRole
    expires_at: datetime


class AuditLogOut(Model):
    id: uuid.UUID
    action: str
    actor: UserRef | None
    actor_type: str
    target_type: str | None
    target_id: str | None
    metadata: dict[str, Any]
    ip_address: str | None
    created_at: datetime


# ---- integrations ---------------------------------------------------------
class CatalogItemOut(Model):
    key: str
    name: str
    description: str
    category: str
    auth_type: str
    capabilities: list[str]
    status: Literal["available", "requires_approval", "in_development", "unsupported"]
    status_note: str | None
    docs_url: str | None
    connect_via: Literal["native", "mcp"]
    priority: bool = False
    connectable: bool = False  # implemented natively *and* configured on this server
    setup_hint: str | None = None  # for platform admins when a native connector isn't configured


# ---- app connections (Phase 3) ------------------------------------------------
class ConnectionOut(Model):
    id: uuid.UUID
    connector_key: str
    connector_name: str
    slug: str
    account_label: str
    scopes: list[str]
    status: Literal["active", "expired", "error"]
    last_error: str | None
    last_used_at: datetime | None
    created_at: datetime
    owner: UserRef | None
    is_mine: bool
    tool_count: int = 0
    enabled_tool_count: int = 0


class ConnectAuthorizeOut(Model):
    authorization_url: str


class ConnectTokenIn(Model):
    token: Annotated[str, StringConstraints(min_length=1, max_length=512, strip_whitespace=True)]


# ---- MCP --------------------------------------------------------------------
class AuthNone(Model):
    type: Literal["none"]


class AuthBearer(Model):
    type: Literal["bearer"]
    token: Annotated[str, StringConstraints(min_length=1, max_length=4096)]


class AuthApiKey(Model):
    type: Literal["api_key"]
    header_name: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    api_key: Annotated[str, StringConstraints(min_length=1, max_length=4096)]


McpAuthIn = Annotated[AuthNone | AuthBearer | AuthApiKey, Field(discriminator="type")]


class Capabilities(Model):
    tools: bool = True
    resources: bool = True
    prompts: bool = True


def _check_headers(value: dict[str, str] | None) -> dict[str, str] | None:
    # Names/values are policy-checked in the route (to return code=header_not_allowed); only size here.
    if value is not None and len(value) > 20:
        raise ValueError("at most 20 custom headers")
    return value


class McpServerCreateIn(Model):
    name: Name
    description: Annotated[str, StringConstraints(max_length=2000)] | None = None
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=2048)]
    transport: Literal["streamable_http", "sse"] = "streamable_http"
    auth: McpAuthIn = Field(default_factory=lambda: AuthNone(type="none"))
    custom_headers: dict[str, str] | None = None
    timeout_seconds: Annotated[int, Field(ge=1, le=120)] = 30
    enabled_capabilities: Capabilities = Field(default_factory=Capabilities)

    @field_validator("custom_headers")
    @classmethod
    def _headers(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        return _check_headers(value)


class McpServerUpdateIn(Model):
    name: Name | None = None
    description: Annotated[str, StringConstraints(max_length=2000)] | None = None
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=2048)] | None = None
    transport: Literal["streamable_http", "sse"] | None = None
    auth: McpAuthIn | None = None
    custom_headers: dict[str, str] | None = None
    timeout_seconds: Annotated[int, Field(ge=1, le=120)] | None = None
    enabled_capabilities: Capabilities | None = None

    @field_validator("custom_headers")
    @classmethod
    def _headers(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        return _check_headers(value)


class McpServerOut(Model):
    id: uuid.UUID
    name: str
    slug: str
    description: str | None
    url: str
    transport: str
    auth_type: str
    has_credential: bool
    credential_hint: str | None
    custom_header_names: list[str]
    timeout_seconds: int
    enabled: bool
    enabled_capabilities: dict[str, bool]
    status: str
    last_checked_at: datetime | None
    last_error: str | None
    consecutive_failures: int
    protocol_version: str | None
    server_info: dict[str, Any] | None
    capabilities: dict[str, Any] | None
    tool_count: int = 0
    enabled_tool_count: int = 0
    tools_needing_review: int = 0
    created_at: datetime
    updated_at: datetime


class GatewayErrorOut(Model):
    code: str
    message: str


class TestResultOut(Model):
    ok: bool
    latency_ms: int | None = None
    protocol_version: str | None = None
    server_info: dict[str, Any] | None = None
    capabilities: dict[str, Any] | None = None
    error: GatewayErrorOut | None = None


class ToolAnnotationsOut(Model):
    read_only_hint: bool | None = None
    destructive_hint: bool | None = None
    idempotent_hint: bool | None = None
    open_world_hint: bool | None = None


class McpToolOut(Model):
    id: uuid.UUID
    server_id: uuid.UUID | None
    connection_id: uuid.UUID | None = None
    server_name: str
    name: str
    qualified_name: str
    title: str | None
    description: str | None
    input_schema: dict[str, Any]
    output_schema: dict[str, Any] | None
    annotations: ToolAnnotationsOut
    enabled: bool
    policy: Literal["allow", "require_approval", "deny"]
    review_state: Literal["new", "approved", "changed"]
    previous_definition: dict[str, Any] | None
    is_available: bool
    definition_hash: str
    first_seen_at: datetime
    last_seen_at: datetime
    updated_at: datetime


class McpToolUpdateIn(Model):
    enabled: bool | None = None
    policy: Literal["allow", "require_approval", "deny"] | None = None
    acknowledge_change: bool | None = None


class DiscoveryResultOut(Model):
    added: int
    updated: int
    removed: int
    changed_requiring_review: int
    rejected: list[dict[str, str]]
    tools: list[McpToolOut]
    resources_count: int
    prompts_count: int


class McpResourceOut(Model):
    uri: str | None
    name: str | None
    title: str | None
    description: str | None
    mime_type: str | None


class PromptArgumentOut(Model):
    name: str | None
    description: str | None
    required: bool


class McpPromptOut(Model):
    name: str | None
    title: str | None
    description: str | None
    arguments: list[PromptArgumentOut]


class ExecuteIn(Model):
    arguments: dict[str, Any] = Field(default_factory=dict)


class ExecutionErrorOut(Model):
    code: str
    message: str | None


class ExecutionOut(Model):
    id: uuid.UUID
    server_id: uuid.UUID | None
    connection_id: uuid.UUID | None = None
    server_name: str
    tool_id: uuid.UUID | None
    tool_name: str
    qualified_name: str
    status: Literal["pending_approval", "running", "succeeded", "failed", "rejected"]
    source: str
    arguments: dict[str, Any]
    result: dict[str, Any] | None
    error: ExecutionErrorOut | None
    requested_by: UserRef | None
    approved_by: UserRef | None
    duration_ms: int | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


# ---- overview ---------------------------------------------------------------
class OverviewOut(Model):
    mcp: dict[str, int]
    executions: dict[str, int]
    apps: dict[str, int]
    recent_executions: list[ExecutionOut]
    recent_activity: list[AuditLogOut]
    members: int
    plan: PlanRef
    usage: dict[str, int]


class ConnectionTestOut(Model):
    ok: bool
    connection: ConnectionOut
    error: GatewayErrorOut | None = None


# ---- AI assistant (Phase 4) ----------------------------------------------------
class AssistantToolOut(Model):
    name: str
    title: str
    source: str
    needs_approval: bool


class AssistantStatusOut(Model):
    enabled: bool
    model: str
    credits_used: int
    credits_limit: int | None
    tools: list[AssistantToolOut]


class ConversationOut(Model):
    id: uuid.UUID
    title: str
    status: Literal["idle", "running", "awaiting_approval"]
    created_at: datetime
    updated_at: datetime


class ChatPartOut(Model):
    type: Literal["text", "tool_call"]
    text: str | None = None
    tool_use_id: str | None = None
    name: str | None = None
    title: str | None = None
    source: str | None = None
    arguments: Any = None
    status: str | None = None
    error: str | None = None
    execution: ExecutionOut | None = None


class ChatMessageOut(Model):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    parts: list[ChatPartOut]
    created_at: datetime


class ConversationDetailOut(ConversationOut):
    messages: list[ChatMessageOut]


class SendMessageIn(Model):
    text: Annotated[str, StringConstraints(min_length=1, max_length=20_000, strip_whitespace=True)]


class RenameConversationIn(Model):
    title: Annotated[str, StringConstraints(min_length=1, max_length=120, strip_whitespace=True)]


# ---- AI agents (Phase 5) --------------------------------------------------------------
ToolKey = Annotated[str, StringConstraints(pattern=r"^(app|mcp):[a-z0-9_]{1,40}/[A-Za-z0-9_.\-]{1,128}$")]
ApprovalMode = Literal["policy", "always", "read_only"]
Visibility = Literal["private", "workspace"]


class AgentIn(Model):
    name: Annotated[str, StringConstraints(min_length=1, max_length=80, strip_whitespace=True)]
    description: Annotated[str, StringConstraints(max_length=500, strip_whitespace=True)] = ""
    instructions: Annotated[str, StringConstraints(max_length=8000)] = ""
    tools: Annotated[list[ToolKey], Field(max_length=100)] = []
    approval_mode: ApprovalMode = "policy"
    max_steps: Annotated[int, Field(ge=1, le=20)] = 6
    visibility: Visibility = "private"


class AgentPatchIn(Model):
    name: Annotated[str, StringConstraints(min_length=1, max_length=80, strip_whitespace=True)] | None = None
    description: Annotated[str, StringConstraints(max_length=500, strip_whitespace=True)] | None = None
    instructions: Annotated[str, StringConstraints(max_length=8000)] | None = None
    tools: Annotated[list[ToolKey], Field(max_length=100)] | None = None
    approval_mode: ApprovalMode | None = None
    max_steps: Annotated[int, Field(ge=1, le=20)] | None = None
    visibility: Visibility | None = None


class AgentToolOptionOut(Model):
    key: str
    title: str
    app: str
    description: str
    read_only: bool
    needs_approval: bool


class AgentOut(Model):
    id: uuid.UUID
    name: str
    description: str
    instructions: str
    tools: list[str]
    approval_mode: ApprovalMode
    max_steps: int
    visibility: Visibility
    created_by: UserRef | None
    is_mine: bool
    can_edit: bool
    missing_tools: list[str]
    run_count: int
    last_run_at: datetime | None
    created_at: datetime
    updated_at: datetime


# ---- Workflow Automation ----------------------------------------------------------
class WorkflowIssueOut(Model):
    node_id: str | None
    field: str | None
    message: str


class WorkflowRunBrief(Model):
    id: uuid.UUID
    status: str
    created_at: datetime


class WorkflowSummaryOut(Model):
    id: uuid.UUID
    name: str
    description: str
    enabled: bool
    trigger_kind: Literal["manual", "schedule", "webhook"]
    trigger_summary: str
    next_run_at: datetime | None
    version: int
    valid: bool
    last_run: WorkflowRunBrief | None
    run_count: int
    last_error: str | None
    created_at: datetime
    updated_at: datetime


class WorkflowDetailOut(WorkflowSummaryOut):
    graph: dict[str, Any]
    issues: list[WorkflowIssueOut]
    webhook_url: str | None


class WorkflowCreateIn(Model):
    name: Name
    description: Annotated[str, StringConstraints(max_length=500)] = ""
    graph: dict[str, Any] | None = None
    template_key: Annotated[str, StringConstraints(max_length=60)] | None = None


class WorkflowUpdateIn(Model):
    name: Name | None = None
    description: Annotated[str, StringConstraints(max_length=500)] | None = None
    graph: dict[str, Any] | None = None
    enabled: bool | None = None


class WorkflowImportIn(Model):
    document: dict[str, Any]


class WorkflowTemplateOut(Model):
    key: str
    name: str
    description: str
    apps: list[str]
    graph: dict[str, Any]


class WorkflowToolOptionOut(AgentToolOptionOut):
    input_schema: dict[str, Any]


class WorkflowVersionOut(Model):
    version: int
    created_at: datetime
    created_by: UserRef | None
    node_count: int


class WorkflowRunIn(Model):
    input: dict[str, Any] | None = None


class WorkflowRunErrorOut(Model):
    code: str
    message: str | None
    node_id: str | None = None


class WorkflowRunOut(Model):
    id: uuid.UUID
    workflow_id: uuid.UUID
    workflow_name: str
    version: int
    status: Literal["queued", "running", "waiting", "succeeded", "failed", "cancelled"]
    trigger: Literal["manual", "schedule", "webhook"]
    input: Any
    output: Any | None
    error: WorkflowRunErrorOut | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class WorkflowStepOut(Model):
    id: uuid.UUID
    node_id: str
    node_type: str
    status: Literal["running", "waiting", "succeeded", "failed", "skipped", "cancelled"]
    attempt: int
    input: Any | None
    output: Any | None
    error: WorkflowRunErrorOut | None
    waiting_for: Literal["approval", "action_approval", "delay", "retry"] | None
    resume_at: datetime | None
    execution: ExecutionOut | None
    started_at: datetime
    finished_at: datetime | None


class WorkflowRunDetailOut(WorkflowRunOut):
    graph: dict[str, Any]
    steps: list[WorkflowStepOut]


class WebhookAcceptedOut(Model):
    run_id: uuid.UUID
    status: str
    duplicate: bool


# ---- MCP Marketplace -------------------------------------------------------------------
MarketplaceCategory = Literal["developer", "docs", "search", "data", "productivity", "business", "other"]


class MarketplaceToolOut(Model):
    name: str
    description: str


class MarketplaceVerificationOut(Model):
    status: Literal["verified", "auth_required", "failed", "unverified"]
    checked_at: datetime | None
    protocol_version: str | None
    server_info: dict[str, Any] | None
    tools: list[MarketplaceToolOut]
    error: str | None


class MarketplaceListingOut(Model):
    id: uuid.UUID
    slug: str
    name: str
    publisher: str
    description: str
    category: MarketplaceCategory
    tags: list[str]
    url: str
    transport: Literal["streamable_http", "sse"]
    auth_type: Literal["none", "bearer", "api_key", "oauth"]
    auth_header_name: str | None
    auth_help: str | None
    docs_url: str | None
    source: Literal["curated", "admin"]
    published: bool
    verification: MarketplaceVerificationOut
    installable: bool
    installed_server_id: uuid.UUID | None = None


_Slug = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=2, max_length=60,
                                         pattern=r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")]
_Url = Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=2048)]


class MarketplaceListingIn(Model):
    slug: _Slug
    name: Name
    publisher: Name
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]
    category: MarketplaceCategory = "other"
    tags: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]] = Field(
        default_factory=list, max_length=10)
    url: _Url
    transport: Literal["streamable_http", "sse"] = "streamable_http"
    auth_type: Literal["none", "bearer", "api_key", "oauth"] = "none"
    auth_header_name: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None = None
    auth_help: Annotated[str, StringConstraints(max_length=1000)] | None = None
    docs_url: _Url | None = None
    published: bool = True


class MarketplaceListingUpdateIn(Model):
    slug: _Slug | None = None
    name: Name | None = None
    publisher: Name | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)] | None = None
    category: MarketplaceCategory | None = None
    tags: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]] | None = Field(
        default=None, max_length=10)
    url: _Url | None = None
    transport: Literal["streamable_http", "sse"] | None = None
    auth_type: Literal["none", "bearer", "api_key", "oauth"] | None = None
    auth_header_name: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None = None
    auth_help: Annotated[str, StringConstraints(max_length=1000)] | None = None
    docs_url: _Url | None = None
    published: bool | None = None


class MarketplaceInstallIn(Model):
    credential: Annotated[str, StringConstraints(min_length=1, max_length=4096)] | None = None
    name: Name | None = None


class MarketplaceInstallOut(Model):
    server: McpServerOut
    discovery: DiscoveryResultOut | None
    discovery_error: GatewayErrorOut | None


# ---- Knowledge Base & Universal Search -------------------------------------------------
Visibility = Literal["private", "workspace"]


class KnowledgeDocumentOut(Model):
    id: uuid.UUID
    title: str
    source_type: Literal["file", "url", "text"]
    filename: str | None
    mime_type: str | None
    size_bytes: int
    source_url: str | None
    visibility: Visibility
    ai_allowed: bool
    status: Literal["processing", "ready", "failed"]
    error: str | None
    chunk_count: int
    char_count: int
    semantic: bool
    owner: UserRef | None
    is_mine: bool
    created_at: datetime
    updated_at: datetime


class KnowledgeChunkOut(Model):
    id: uuid.UUID
    ordinal: int
    location: str | None
    text: str


class KnowledgeDocumentDetailOut(KnowledgeDocumentOut):
    chunks: list[KnowledgeChunkOut]


class KnowledgeUrlIn(Model):
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=2048)]
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    visibility: Visibility = "private"
    ai_allowed: bool = True


class KnowledgeTextIn(Model):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    text: Annotated[str, StringConstraints(min_length=1, max_length=2_000_000)]
    visibility: Visibility = "private"
    ai_allowed: bool = True


class KnowledgeUpdateIn(Model):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    visibility: Visibility | None = None
    ai_allowed: bool | None = None


class SearchHitOut(Model):
    document_id: uuid.UUID
    document_title: str
    chunk_id: uuid.UUID
    location: str | None
    snippet: str
    score: float
    match: Literal["keyword", "semantic", "both"]


class KnowledgeSearchIn(Model):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    limit: Annotated[int, Field(ge=1, le=30)] = 10
    document_ids: list[uuid.UUID] | None = None


class KnowledgeSearchOut(Model):
    hits: list[SearchHitOut]
    semantic: bool


class KnowledgeAskIn(Model):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    document_ids: list[uuid.UUID] | None = None


class AskSourceOut(SearchHitOut):
    n: int


class KnowledgeAskOut(Model):
    answer: str
    sources: list[AskSourceOut]
    grounded: bool


class SearchConversationOut(Model):
    id: uuid.UUID
    title: str
    snippet: str
    updated_at: datetime


class SearchAgentOut(Model):
    id: uuid.UUID
    name: str
    description: str


class SearchWorkflowOut(Model):
    id: uuid.UUID
    name: str
    description: str
    enabled: bool


class SearchToolOut(Model):
    id: uuid.UUID
    qualified_name: str
    title: str
    source: str


class AppSearchItemOut(Model):
    title: str
    snippet: str
    url: str | None = None
    date: str | None = None


class AppSearchOut(Model):
    app: str
    status: Literal["ok", "error", "not_connected"]
    error: str | None = None
    items: list[AppSearchItemOut] = Field(default_factory=list)


class UniversalSearchOut(Model):
    query: str
    knowledge: list[SearchHitOut]
    conversations: list[SearchConversationOut]
    agents: list[SearchAgentOut]
    workflows: list[SearchWorkflowOut]
    tools: list[SearchToolOut]
    apps: list[AppSearchOut]


class SearchHistoryOut(Model):
    id: uuid.UUID
    query: str
    kind: Literal["search", "ask"]
    created_at: datetime


# ---- AI memory, tasks, calendar, notifications ------------------------------------------
MemoryKind = Literal["preference", "profile", "project", "responsibility", "note"]
_MemoryText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class MemoryOut(Model):
    id: uuid.UUID
    kind: MemoryKind
    content: str
    enabled: bool
    source: Literal["manual", "suggested"]
    agent_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class MemoryListOut(Model):
    enabled: bool
    items: list[MemoryOut]


class MemoryIn(Model):
    kind: MemoryKind = "note"
    content: _MemoryText
    agent_id: uuid.UUID | None = None
    source: Literal["manual", "suggested"] = "manual"


class MemoryUpdateIn(Model):
    kind: MemoryKind | None = None
    content: _MemoryText | None = None
    enabled: bool | None = None


class MemorySettingsIn(Model):
    enabled: bool


class MemorySettingsOut(Model):
    enabled: bool


class MemorySuggestIn(Model):
    conversation_id: uuid.UUID


class MemorySuggestionOut(Model):
    kind: MemoryKind
    content: str


class MemorySuggestOut(Model):
    suggestions: list[MemorySuggestionOut]


TaskStatus = Literal["todo", "in_progress", "blocked", "done"]
TaskPriority = Literal["low", "medium", "high", "urgent"]


class TaskSourceIn(Model):
    type: Literal["manual", "ai", "email", "github", "workflow"] = "manual"
    url: Annotated[str, StringConstraints(max_length=2048)] | None = None
    label: Annotated[str, StringConstraints(max_length=200)] | None = None


class TaskOut(Model):
    id: uuid.UUID
    title: str
    description: str
    status: TaskStatus
    priority: TaskPriority
    due_at: datetime | None
    remind_at: datetime | None
    assignee: UserRef | None
    created_by: UserRef | None
    visibility: Visibility
    position: float
    source: TaskSourceIn
    overdue: bool
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


_TaskTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]


class TaskIn(Model):
    title: _TaskTitle
    description: Annotated[str, StringConstraints(max_length=20_000)] = ""
    status: TaskStatus = "todo"
    priority: TaskPriority = "medium"
    due_at: datetime | None = None
    remind_at: datetime | None = None
    assignee_id: uuid.UUID | None = None
    visibility: Visibility = "private"
    source: TaskSourceIn | None = None


class TaskUpdateIn(Model):
    title: _TaskTitle | None = None
    description: Annotated[str, StringConstraints(max_length=20_000)] | None = None
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    due_at: datetime | None = None
    remind_at: datetime | None = None
    assignee_id: uuid.UUID | None = None
    visibility: Visibility | None = None


class TaskMoveIn(Model):
    id: uuid.UUID
    status: TaskStatus
    position: float


class TaskReorderIn(Model):
    moves: list[TaskMoveIn] = Field(max_length=200)


class TaskSuggestIn(Model):
    text: Annotated[str, StringConstraints(min_length=1, max_length=20_000)]


class TaskSuggestionOut(Model):
    title: str
    description: str
    priority: TaskPriority
    due_at: datetime | None


class TaskSuggestOut(Model):
    suggestions: list[TaskSuggestionOut]


class CalendarEventOut(Model):
    id: str
    source: Literal["omnidesk", "google"]
    title: str
    description: str
    location: str
    start: datetime
    end: datetime
    all_day: bool
    visibility: Visibility
    url: str | None
    editable: bool
    conflicts_with: list[str]


class CalendarSourceOut(Model):
    source: Literal["google"]
    status: Literal["ok", "error", "not_connected"]
    error: str | None = None


class CalendarEventsOut(Model):
    events: list[CalendarEventOut]
    sources: list[CalendarSourceOut]


class CalendarEventIn(Model):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    description: Annotated[str, StringConstraints(max_length=8000)] = ""
    location: Annotated[str, StringConstraints(max_length=500)] = ""
    start: datetime
    end: datetime
    all_day: bool = False
    visibility: Visibility = "private"
    target: Literal["omnidesk", "google"] = "omnidesk"


class CalendarEventUpdateIn(Model):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)] | None = None
    description: Annotated[str, StringConstraints(max_length=8000)] | None = None
    location: Annotated[str, StringConstraints(max_length=500)] | None = None
    start: datetime | None = None
    end: datetime | None = None
    all_day: bool | None = None
    visibility: Visibility | None = None


class CalendarEventEnvelope(Model):
    event: CalendarEventOut


class WorkingHours(Model):
    start: Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")] = "09:00"
    end: Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")] = "18:00"


class AvailabilityIn(Model):
    start_date: date
    end_date: date
    duration_minutes: Annotated[int, Field(ge=15, le=480)] = 30
    working_hours: WorkingHours = Field(default_factory=WorkingHours)
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = Field(default_factory=lambda: [0, 1, 2, 3, 4])
    sources: list[Literal["omnidesk", "google"]] = Field(default_factory=lambda: ["omnidesk", "google"])


class SlotOut(Model):
    start: datetime
    end: datetime


class AvailabilityOut(Model):
    slots: list[SlotOut]
    timezone: str


NotificationKind = Literal["approval_requested", "workflow_failed", "workflow_waiting", "task_due", "task_assigned",
                           "integration_alert", "knowledge_failed", "billing",
                           "support_access", "system"]


class NotificationOut(Model):
    id: uuid.UUID
    kind: NotificationKind
    title: str
    body: str
    link: str | None
    read: bool
    created_at: datetime


class NotificationCountOut(Model):
    unread: int


class ChannelPrefs(Model):
    in_app: bool
    email: bool


# ---- billing (Phase 7) ------------------------------------------------------
class UsageLineOut(Model):
    key: str
    label: str
    used: int
    limit: int | None
    period: Literal["month", "day", "total"]


class SubscriptionOut(Model):
    status: str
    managed_by: Literal["stripe", "internal"]
    current_period_end: datetime | None
    cancel_at_period_end: bool
    has_billing_account: bool


class BillingOut(Model):
    plan: PlanOut
    subscription: SubscriptionOut
    stripe_enabled: bool
    can_manage: bool
    usage: list[UsageLineOut]


class CheckoutIn(Model):
    plan_key: str = Field(min_length=1, max_length=32)


class CheckoutOut(Model):
    status: Literal["checkout", "updated"]
    url: str | None
    plan_key: str


class UrlOut(Model):
    url: str


class InvoiceOut(Model):
    id: str
    number: str | None
    status: str | None
    amount_due: int
    amount_paid: int
    currency: str
    created: datetime | None
    hosted_invoice_url: str | None
    invoice_pdf: str | None


# ---- analytics, super admin, support access (Phase 7) ---------------------
class AnalyticsOut(Model):
    days: int
    timezone: str
    totals: dict[str, int]
    daily: list[dict[str, Any]]
    top_tools: list[dict[str, Any]]
    executions_by_source: dict[str, int]
    top_workflows: list[dict[str, Any]]
    members: list[dict[str, Any]]


class AdminOverviewOut(Model):
    users: dict[str, int]
    workspaces: dict[str, int]
    plans: list[dict[str, Any]]
    mrr_cents: int
    signups_30d: list[dict[str, Any]]
    usage_month: dict[str, float]
    health_24h: dict[str, int | None]
    system: dict[str, Any]


class AdminWorkspaceOut(Model):
    id: uuid.UUID
    name: str
    type: str
    plan_key: str
    subscription_status: str
    managed_by: Literal["stripe", "internal"]
    members: int
    owner: UserRef | None
    created_at: datetime


class SupportGrantOut(Model):
    id: uuid.UUID
    workspace_id: uuid.UUID
    workspace_name: str | None = None
    admin: UserRef | None
    reason: str
    hours: int
    status: Literal["requested", "approved", "denied", "revoked", "expired"]
    requested_at: datetime
    decided_by: UserRef | None
    decided_at: datetime | None
    expires_at: datetime | None
    active: bool


class AdminWorkspaceDetailOut(AdminWorkspaceOut):
    counts: dict[str, int]
    support_grants: list[SupportGrantOut]


class AdminUserOut(Model):
    id: uuid.UUID
    email: str
    full_name: str
    is_active: bool
    is_platform_admin: bool
    email_verified: bool
    workspaces: int
    last_login_at: datetime | None
    created_at: datetime


class AdminPlanIn(Model):
    plan_key: str = Field(min_length=1, max_length=32)
    reason: str = Field(min_length=3, max_length=500)


class AdminReasonIn(Model):
    reason: str = Field(min_length=3, max_length=500)


class SupportRequestIn(Model):
    reason: str = Field(min_length=10, max_length=500)
    hours: int = Field(default=4, ge=1, le=72)


class DiagnosticsOut(Model):
    workspace_id: uuid.UUID
    expires_at: datetime
    mcp_servers: list[dict[str, Any]]
    failed_executions: list[dict[str, Any]]
    failed_workflow_runs: list[dict[str, Any]]
    failed_documents: list[dict[str, Any]]
    integrations: list[dict[str, Any]]


# ---- enterprise SSO (Phase 7) ----------------------------------------------
class DomainIn(Model):
    domain: str = Field(min_length=3, max_length=253)


class DomainOut(Model):
    id: uuid.UUID
    domain: str
    verified: bool
    verified_at: datetime | None
    last_checked_at: datetime | None
    txt_name: str
    txt_value: str


class SsoConnectionIn(Model):
    issuer: str = Field(min_length=8, max_length=500)
    client_id: str = Field(min_length=1, max_length=255)
    client_secret: str | None = Field(default=None, min_length=1, max_length=2000)
    default_role: Literal["member", "viewer"] = "member"
    enabled: bool = True
    enforce: bool = False


class SsoConnectionOut(Model):
    issuer: str
    client_id: str
    has_client_secret: bool
    default_role: str
    enabled: bool
    enforce: bool
    last_login_at: datetime | None
    last_error: str | None
    updated_at: datetime


class SsoSettingsOut(Model):
    available: bool
    unavailable_reason: str | None
    callback_url: str
    domains: list[DomainOut]
    connection: SsoConnectionOut | None


class SsoStartIn(Model):
    email: EmailStr
    redirect_to: str | None = Field(default=None, max_length=512)
