"""Process-wide service container (built once at startup, attached to `app.state.services`)."""

from __future__ import annotations

from dataclasses import dataclass

import httpx

from omnidesk.assistant.llm import LlmClient
from omnidesk.assistant.service import AssistantService
from omnidesk.billing.service import BillingService
from omnidesk.core.config import Settings
from omnidesk.core.crypto import KeyRing
from omnidesk.core.db import Database
from omnidesk.core.email import EmailSender, build_email_sender
from omnidesk.core.net import EgressPolicy
from omnidesk.core.ratelimit import Limiter, build_limiter
from omnidesk.core.storage import FileStore, LocalFileStore
from omnidesk.integrations.service import ConnectionService
from omnidesk.knowledge.service import KnowledgeService
from omnidesk.mcp.client import McpClientFactory, McpGatewayClient
from omnidesk.mcp.service import McpService
from omnidesk.services.notifications import Notifier
from omnidesk.services.productivity import ProductivityService
from omnidesk.services.retention import RetentionService
from omnidesk.services.secrets import DatabaseSecretStore
from omnidesk.services.sso import SsoService
from omnidesk.workflows.engine import WorkflowService


@dataclass
class Services:
    settings: Settings
    db: Database
    limiter: Limiter
    email: EmailSender
    secrets: DatabaseSecretStore
    egress: EgressPolicy
    mcp: McpService
    connections: ConnectionService
    assistant: AssistantService
    workflows: WorkflowService
    knowledge: KnowledgeService
    store: FileStore
    notifier: Notifier
    productivity: ProductivityService
    billing: BillingService
    sso: SsoService
    retention: RetentionService

    async def close(self) -> None:
        await self.assistant.close()
        await self.connections.close()
        await self.billing.close()
        await self.limiter.close()
        await self.db.dispose()


def build_services(settings: Settings, *, email: EmailSender | None = None, limiter: Limiter | None = None,
                   egress: EgressPolicy | None = None, connector_http: httpx.AsyncClient | None = None,
                   llm: LlmClient | None = None, store: FileStore | None = None) -> Services:
    db = Database(settings)
    limiter = limiter or build_limiter(settings.redis_url)
    secrets = DatabaseSecretStore(KeyRing(settings.secret_encryption_keys.get_secret_value()))
    egress = egress or EgressPolicy(allow_http=settings.mcp_allow_http,
                                    allow_private_networks=settings.mcp_allow_private_networks)
    client = McpGatewayClient(McpClientFactory(egress), max_tools=settings.mcp_max_tools_per_server)
    mcp = McpService(settings, client, secrets, limiter)
    connections = ConnectionService(settings, secrets, limiter, http=connector_http)
    mcp.connections = connections
    email = email or build_email_sender(settings)
    store = store or LocalFileStore(settings.storage_dir)
    assistant = AssistantService(settings, db, mcp, llm=llm)
    notifier = Notifier(settings, email)
    mcp.notifier = notifier
    workflows = WorkflowService(settings, db, mcp, assistant, secrets, egress, email)
    workflows.notifier = notifier
    knowledge = KnowledgeService(settings, db, store, assistant, egress)
    knowledge.notifier = notifier
    return Services(
        settings=settings, db=db, limiter=limiter, email=email, secrets=secrets,
        egress=egress, mcp=mcp, connections=connections, assistant=assistant,
        workflows=workflows, knowledge=knowledge, store=store, notifier=notifier,
        productivity=ProductivityService(db, assistant, notifier),
        billing=BillingService(settings, db, notifier, ai_credits=assistant.credits_used,
                               workflow_runs=workflows.runs_this_month),
        sso=SsoService(db, egress),
        retention=RetentionService(settings, db),
    )
