"""Operator CLI.

    python -m omnidesk.cli check-config      validate configuration and connectivity
    python -m omnidesk.cli rotate-secrets    re-wrap all credential data keys with the active key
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


def main() -> int:
    parser = argparse.ArgumentParser(prog="omnidesk")
    parser.add_argument("command", choices=["check-config", "rotate-secrets"])
    args = parser.parse_args()
    return asyncio.run(_check() if args.command == "check-config" else _rotate())


if __name__ == "__main__":
    sys.exit(main())
