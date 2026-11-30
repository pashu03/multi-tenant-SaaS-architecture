"""ORM models. Importing this package registers every table on `Base.metadata`."""

from omnidesk.models.agents import AiAgent
from omnidesk.models.assistant import AssistantConversation, AssistantMessage
from omnidesk.models.audit import AuditLog
from omnidesk.models.billing import Plan, Subscription
from omnidesk.models.connections import AppConnection
from omnidesk.models.identity import EmailToken, OAuthAccount, User, UserSession
from omnidesk.models.mcp import McpExecution, McpServer, McpTool
from omnidesk.models.secrets import Secret
from omnidesk.models.tenancy import Invitation, Workspace, WorkspaceMember

__all__ = [
    "AiAgent",
    "AppConnection",
    "AssistantConversation",
    "AssistantMessage",
    "AuditLog",
    "EmailToken",
    "Invitation",
    "McpExecution",
    "McpServer",
    "McpTool",
    "OAuthAccount",
    "Plan",
    "Secret",
    "Subscription",
    "User",
    "UserSession",
    "Workspace",
    "WorkspaceMember",
]
