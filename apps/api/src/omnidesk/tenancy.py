"""Deterministic role → permission mapping (the authorization source of truth)."""

from __future__ import annotations

from typing import Final

ALL_PERMISSIONS: Final = (
    "workspace.read", "workspace.update", "workspace.delete",
    "members.read", "members.invite", "members.manage",
    "integrations.read", "integrations.connect", "integrations.manage",
    "agents.create", "workflows.create", "knowledge.create",
    "mcp.read", "mcp.manage", "mcp.execute", "mcp.approve",
    "audit.read",
    "billing.read", "billing.manage",
)

_READ = {"workspace.read", "members.read", "integrations.read", "mcp.read"}

ROLE_PERMISSIONS: Final[dict[str, frozenset[str]]] = {
    "owner": frozenset(ALL_PERMISSIONS),
    "admin": frozenset(set(ALL_PERMISSIONS) - {"workspace.delete", "billing.manage"}),
    # Members connect and use their *own* apps; integrations.manage (removing anyone's) is admin+.
    "member": frozenset(_READ | {"mcp.execute", "integrations.connect", "agents.create", "workflows.create",
                                    "knowledge.create"}),
    "viewer": frozenset(_READ),
}

ROLE_RANK: Final = {"viewer": 0, "member": 1, "admin": 2, "owner": 3}
ASSIGNABLE_BY_INVITE: Final = ("admin", "member", "viewer")


def permissions_for(role: str) -> frozenset[str]:
    return ROLE_PERMISSIONS.get(role, frozenset())


def can_assign_role(actor_role: str, target_current_role: str | None, new_role: str) -> bool:
    """Admins manage members below owner and cannot grant owner; owners can do anything."""
    if actor_role == "owner":
        return True
    if actor_role != "admin":
        return False
    if new_role == "owner" or target_current_role == "owner":
        return False
    return True
