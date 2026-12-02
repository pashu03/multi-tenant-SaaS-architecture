"""ORM models. Importing this package registers every table on `Base.metadata`."""

from omnidesk.models.agents import AiAgent
from omnidesk.models.assistant import AssistantConversation, AssistantMessage
from omnidesk.models.audit import AuditLog
from omnidesk.models.billing import BillingEvent, Plan, Subscription
from omnidesk.models.connections import AppConnection
from omnidesk.models.enterprise import SsoConnection, SupportAccessGrant, WorkspaceDomain
from omnidesk.models.identity import EmailToken, OAuthAccount, User, UserSession
from omnidesk.models.knowledge import KnowledgeChunk, KnowledgeDocument, SearchHistory
from omnidesk.models.marketplace import MarketplaceListing
from omnidesk.models.mcp import McpExecution, McpServer, McpTool
from omnidesk.models.productivity import (
    AiUsageEvent,
    CalendarEvent,
    MemberPreferences,
    Memory,
    Notification,
    Task,
)
from omnidesk.models.secrets import Secret
from omnidesk.models.tenancy import Invitation, Workspace, WorkspaceMember
from omnidesk.models.workflows import Workflow, WorkflowRun, WorkflowRunStep, WorkflowVersion

__all__ = [
    "AiAgent",
    "AiUsageEvent",
    "AppConnection",
    "AssistantConversation",
    "AssistantMessage",
    "AuditLog",
    "BillingEvent",
    "CalendarEvent",
    "EmailToken",
    "Invitation",
    "KnowledgeChunk",
    "KnowledgeDocument",
    "MarketplaceListing",
    "McpExecution",
    "McpServer",
    "McpTool",
    "MemberPreferences",
    "Memory",
    "Notification",
    "OAuthAccount",
    "Plan",
    "SearchHistory",
    "Secret",
    "SsoConnection",
    "Subscription",
    "SupportAccessGrant",
    "Task",
    "User",
    "UserSession",
    "Workflow",
    "WorkflowRun",
    "WorkflowRunStep",
    "WorkflowVersion",
    "Workspace",
    "WorkspaceDomain",
    "WorkspaceMember",
]
