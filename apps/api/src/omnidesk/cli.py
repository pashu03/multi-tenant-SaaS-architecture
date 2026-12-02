"""Operator CLI.

    python -m omnidesk.cli check-config      validate configuration and connectivity
    python -m omnidesk.cli rotate-secrets    re-wrap all credential data keys with the active key
    python -m omnidesk.cli verify-marketplace          check every marketplace listing live
    python -m omnidesk.cli make-admin you@example.com   grant platform-admin rights
    python -m omnidesk.cli stripe-sync                 create the Stripe products/prices for paid plans
    python -m omnidesk.cli send-test-email you@example.com
                                             send one email through the current EMAIL_MODE
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from sqlalchemy import text

from omnidesk.api.state import build_services
from omnidesk.core.config import get_settings


async def _check() -> int:
    settings = get_settings()
    services = build_services(settings)
    try:
        await services.db.ping()
        async with services.db.session() as s:
            role = (await s.execute(
                text("SELECT current_user, rolbypassrls FROM pg_roles WHERE rolname = current_user"))).one()
        print(f"database: ok (runtime role {role[0]}, bypassrls={role[1]})")
        if role[1]:
            print("WARNING: the runtime role bypasses RLS; use a least-privilege role in DATABASE_URL")
        await services.limiter.ping()
        print(f"rate limiter: {services.limiter.backend}")
        print(f"active encryption key: {services.secrets.keyring.active_key_id}")
        print(f"email: EMAIL_MODE={settings.email_mode}"
              + (f" (caught in {settings.mock_inbox_url})" if settings.email_mode == "mock"
                 else f" via {settings.smtp_host}:{settings.smtp_port}"))
        print(f"environment: {settings.app_env}")
        return 0
    finally:
        await services.close()


async def _rotate() -> int:
    services = build_services(get_settings())
    try:
        async with services.db.system_session() as s:
            count = await services.secrets.rotate_all(s)
        print(f"re-wrapped {count} secret(s) with key {services.secrets.keyring.active_key_id}")
        return 0
    finally:
        await services.close()


async def _send_test_email(to: str) -> int:
    from omnidesk.core.email import Email, build_email_sender

    settings = get_settings()
    sender = build_email_sender(settings)
    target = f"{sender.config.host}:{sender.config.port}"
    print(f"EMAIL_MODE={settings.email_mode} -> sending via {target} as {settings.email_from}")
    try:
        await sender.send(Email(
            to=to, subject="OmniDesk test email",
            text="If you can read this, OmniDesk email delivery works.",
            html="<p>If you can read this, <strong>OmniDesk email delivery works.</strong></p>",
        ))
    except Exception as exc:
        print(f"FAILED: {type(exc).__name__}: {exc}")
        if settings.email_mode == "real":
            print("Check SMTP_HOST/PORT/USERNAME/PASSWORD. Gmail needs an App Password, not your normal password.")
        else:
            print("Is Mailpit running? docker compose up -d mailpit")
        return 1
    where = f"the Mailpit inbox at {settings.mock_inbox_url}" if settings.email_mode == "mock" else f"{to}'s inbox"
    print(f"Sent. Look in {where}.")
    return 0


async def _verify_marketplace() -> int:
    from omnidesk.marketplace.service import verify_all

    services = build_services(get_settings())
    try:
        async with services.db.system_session() as session:
            results = await verify_all(session, services.mcp.client)
        for slug, status in results.items():
            print(f"{status:14} {slug}")
        return 0
    finally:
        await services.close()


async def _make_admin(email: str) -> int:
    from sqlalchemy import update

    from omnidesk.models import User

    services = build_services(get_settings())
    try:
        async with services.db.system_session() as session:
            result = await session.execute(update(User).where(User.email == email.strip()).values(
                is_platform_admin=True))
        if not result.rowcount:
            print(f"No account with the email {email}.")
            return 1
        print(f"{email} is now a platform administrator.")
        return 0
    finally:
        await services.close()


async def _stripe_sync() -> int:
    services = build_services(get_settings())
    try:
        if not services.billing.enabled:
            print("Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in .env first.")
            return 1
        for line in await services.billing.sync_prices():
            print(line)
        return 0
    finally:
        await services.close()


def main() -> int:
    parser = argparse.ArgumentParser(prog="omnidesk")
    parser.add_argument("command", choices=["check-config", "rotate-secrets", "send-test-email", "verify-marketplace",
                                                "make-admin", "stripe-sync"])
    parser.add_argument("to", nargs="?", help="recipient for send-test-email / email for make-admin")
    args = parser.parse_args()
    if args.command == "verify-marketplace":
        return asyncio.run(_verify_marketplace())
    if args.command == "stripe-sync":
        return asyncio.run(_stripe_sync())
    if args.command == "make-admin":
        if not args.to:
            parser.error("make-admin needs an email address")
        return asyncio.run(_make_admin(args.to))
    if args.command == "send-test-email":
        if not args.to:
            parser.error("send-test-email needs a recipient address")
        return asyncio.run(_send_test_email(args.to))
    return asyncio.run(_check() if args.command == "check-config" else _rotate())


if __name__ == "__main__":
    sys.exit(main())
