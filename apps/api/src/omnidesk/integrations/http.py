"""HTTP client used by connectors: provider auth, timeouts and uniform error mapping.

Connectors only ever call fixed, public provider hosts (api.github.com, *.googleapis.com, …), never
user-supplied URLs, so the MCP egress (SSRF) policy does not apply here.
"""

from __future__ import annotations

from typing import Any

import httpx


class ConnectorError(Exception):
    """A provider call failed. `code` is stable and shown to users; `message` is human-readable."""

    def __init__(self, code: str, message: str, *, status: int | None = None, retry_after: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.retry_after = retry_after


def _provider_message(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return response.text[:300]
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict):
            return str(error.get("message") or error.get("status") or error)[:300]
        for key in ("message", "error_description", "description", "error"):
            if body.get(key):
                return str(body[key])[:300]
    return str(body)[:300]


def raise_for_status(response: httpx.Response, provider: str) -> None:
    if response.is_success:
        return
    status = response.status_code
    detail = _provider_message(response)
    if status == 401:
        raise ConnectorError("auth_failed", f"{provider} rejected the saved credentials. Reconnect the app.",
                             status=status)
    if status == 429 or (status == 403 and response.headers.get("x-ratelimit-remaining") == "0"):
        retry = response.headers.get("retry-after")
        raise ConnectorError("rate_limited", f"{provider} rate limit reached. Try again shortly.", status=status,
                             retry_after=int(retry) if retry and retry.isdigit() else None)
    if status == 403:
        raise ConnectorError("permission_denied",
                             f"{provider} refused this action ({detail}). The account may lack access, or the "
                             "connection is missing a permission: reconnect and grant it.", status=status)
    if status == 404:
        raise ConnectorError("not_found", f"{provider} could not find that item ({detail}).", status=status)
    if 400 <= status < 500:
        raise ConnectorError("provider_rejected", f"{provider} rejected the request: {detail}", status=status)
    raise ConnectorError("provider_error", f"{provider} is having problems (HTTP {status}). Try again later.",
                         status=status)


class ApiClient:
    """Authorized client for one connection. `credentials` is the decrypted secret payload."""

    def __init__(self, http: httpx.AsyncClient, provider: str, credentials: dict[str, Any],
                 headers: dict[str, str] | None = None, timeout: float = 20.0) -> None:
        self.http = http
        self.provider = provider
        self.credentials = credentials
        self.headers = headers or {}
        self.timeout = timeout

    def _auth_headers(self) -> dict[str, str]:
        token = self.credentials.get("access_token")
        return {"Authorization": f"Bearer {token}"} if token else {}

    async def request(self, method: str, url: str, *, params: dict[str, Any] | list[tuple[str, Any]] | None = None,
                      json: Any = None, data: Any = None, headers: dict[str, str] | None = None,
                      authorize: bool = True) -> httpx.Response:
        merged = {**self.headers, **(self._auth_headers() if authorize else {}), **(headers or {})}
        try:
            response = await self.http.request(method, url, params=params, json=json, data=data, headers=merged,
                                                timeout=self.timeout)
        except httpx.TimeoutException as exc:
            raise ConnectorError("timeout", f"{self.provider} did not respond in time.") from exc
        except httpx.HTTPError as exc:
            raise ConnectorError("connection_failed", f"Could not reach {self.provider}.") from exc
        raise_for_status(response, self.provider)
        return response

    async def get_json(self, url: str, **kw: Any) -> Any:
        return _json(await self.request("GET", url, **kw), self.provider)

    async def post_json(self, url: str, **kw: Any) -> Any:
        return _json(await self.request("POST", url, **kw), self.provider)


def _json(response: httpx.Response, provider: str) -> Any:
    if response.status_code == 204 or not response.content:
        return {}
    try:
        return response.json()
    except ValueError as exc:
        raise ConnectorError("provider_error", f"{provider} returned a response that isn't JSON.") from exc
