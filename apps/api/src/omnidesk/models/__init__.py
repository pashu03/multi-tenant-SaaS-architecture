"""ORM models. Importing this package registers every table on `Base.metadata`."""

from omnidesk.models.audit import AuditLog
from omnidesk.models.billing import Plan, Subscription
from omnidesk.models.identity import EmailToken, OAuthAccount, User, UserSession
from omnidesk.models.mcp import McpExecution, McpServer, McpTool
from omnidesk.models.secrets import Secret
from omnidesk.models.tenancy import Invitation, Workspace, WorkspaceMember

__all__ = [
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
