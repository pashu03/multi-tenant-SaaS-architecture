"""Prometheus metrics: route-template labels, operational gauges, access control."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import SecretStr


def _value(text: str, prefix: str) -> float:
    for line in text.splitlines():
        if line.startswith(prefix):
            return float(line.rsplit(" ", 1)[1])
    raise AssertionError(f"{prefix} not found")


async def test_metrics_endpoint(make_user: Any, services: Any, settings: Any,
                                monkeypatch: pytest.MonkeyPatch) -> None:
    user = await make_user()
    for _ in range(3):
        assert (await user.get(user.ws("/billing"))).status_code == 200
    await user.get("/api/v1/does-not-exist")

    r = await user.get("/metrics")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/plain")
    text = r.text
    route = '/api/v1/workspaces/{workspace_id}/billing'
    assert _value(text, f'omnidesk_http_requests_total{{method="GET",route="{route}",status="200"}}') >= 3
    assert 'route="unmatched",status="404"' in text
    assert user.workspace_id not in text  # raw ids never become labels
    assert 'omnidesk_queue_depth{queue="workflow_queued"}' in text
    assert 'omnidesk_mcp_servers{status="healthy"}' in text
    assert "omnidesk_build_info{" in text

    monkeypatch.setattr(settings, "metrics_token", SecretStr("scrape-token"))
    assert (await user.get("/metrics")).status_code == 404
    ok = await user.get("/metrics", headers={"Authorization": "Bearer scrape-token"})
    assert ok.status_code == 200
    monkeypatch.setattr(settings, "metrics_token", None)
    monkeypatch.setattr(settings, "app_env", "production")
    assert (await user.get("/metrics")).status_code == 404  # production requires a token


async def test_security_headers_and_request_ids(new_client: Any) -> None:
    client = new_client()
    r = await client.get("/healthz", headers={"X-Request-ID": "trace-abc-12345"})
    assert r.headers["X-Request-ID"] == "trace-abc-12345"
    for header, value in (("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"),
                          ("Cross-Origin-Opener-Policy", "same-origin"),
                          ("Cross-Origin-Resource-Policy", "same-site")):
        assert r.headers[header] == value
    assert "camera=()" in r.headers["Permissions-Policy"]
    assert "default-src 'none'" in r.headers["Content-Security-Policy"]
    for bad in ("x" * 200, "has spaces in it", "<script>alert(1)</script>", "short"):
        echoed = (await client.get("/healthz", headers={"X-Request-ID": bad})).headers["X-Request-ID"]
        assert echoed != bad and len(echoed) == 32
