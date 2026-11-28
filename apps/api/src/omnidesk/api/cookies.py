"""Session cookie management."""

from __future__ import annotations

from fastapi import Response

from omnidesk.api.deps import ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE
from omnidesk.core.config import Settings
from omnidesk.core.security import create_access_token, new_token
from omnidesk.services.auth import IssuedSession

REFRESH_PATH = "/api/v1/auth"


def set_session_cookies(response: Response, settings: Settings, issued: IssuedSession) -> None:
    access = create_access_token(settings, issued.session.user_id, issued.session.id)
    secure = settings.cookie_secure
    response.set_cookie(ACCESS_COOKIE, access, max_age=settings.access_token_ttl, httponly=True,
                        secure=secure, samesite="lax", path="/")
    response.set_cookie(REFRESH_COOKIE, issued.refresh_token, max_age=settings.refresh_token_ttl, httponly=True,
                        secure=secure, samesite="lax", path=REFRESH_PATH)
    response.set_cookie(CSRF_COOKIE, new_token(24), max_age=settings.refresh_token_ttl, httponly=False,
                        secure=secure, samesite="lax", path="/")


def clear_session_cookies(response: Response, settings: Settings) -> None:
    for name, path in ((ACCESS_COOKIE, "/"), (REFRESH_COOKIE, REFRESH_PATH), (CSRF_COOKIE, "/")):
        response.delete_cookie(name, path=path, secure=settings.cookie_secure, samesite="lax")
