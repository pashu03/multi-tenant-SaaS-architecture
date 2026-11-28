"""Background health monitoring runs per tenant under RLS and updates server status."""

from __future__ import annotations

from typing import Any

from omnidesk.workers.tasks import mcp_health_sweep
from tests import mcp_servers


async def test_health_sweep_updates_status_per_tenant(make_user: Any, tools_server: Any, services: Any) -> None:
    alice = await make_user()
    bob = await make_user()
    r = await alice.post(alice.ws("/mcp/servers"), json={"name": "Live", "url": tools_server.url})
    live = r.json()
    dead_url = f"http://127.0.0.1:{mcp_servers.free_port()}/mcp"
    dead = (await bob.post(bob.ws("/mcp/servers"), json={"name": "Dead", "url": dead_url})).json()
    disabled = (await bob.post(bob.ws("/mcp/servers"), json={"name": "Off", "url": tools_server.url})).json()
    await bob.post(bob.ws(f"/mcp/servers/{disabled['id']}/disconnect"))

    result = await mcp_health_sweep(services)
    assert result == {"checked": 2, "healthy": 1, "failed": 1}  # disabled servers are skipped
    assert (await alice.get(alice.ws(f"/mcp/servers/{live['id']}"))).json()["status"] == "healthy"
    dead_state = (await bob.get(bob.ws(f"/mcp/servers/{dead['id']}"))).json()
    assert dead_state["status"] == "unhealthy" and dead_state["consecutive_failures"] == 1

    # Recently checked servers are not probed again until the interval elapses.
    assert (await mcp_health_sweep(services))["checked"] == 0
