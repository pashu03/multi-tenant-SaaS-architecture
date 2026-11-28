"""Create a local `.env` from `.env.example`, filling every required secret with fresh random values.

Usage:  python scripts/generate_secrets.py [--force]

Refuses to overwrite an existing `.env` unless --force is given. Uses only the standard library.
"""

from __future__ import annotations

import base64
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def b64(n: int) -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(n)).decode().rstrip("=")


def main() -> int:
    target = ROOT / ".env"
    if target.exists() and "--force" not in sys.argv:
        print(".env already exists; pass --force to regenerate (this invalidates stored credentials).")
        return 1

    pg_owner = secrets.token_urlsafe(24)
    pg_app = secrets.token_urlsafe(24)
    values = {
        "JWT_SECRET": b64(48),
        "SECRET_ENCRYPTION_KEYS": f"k1:{base64.b64encode(secrets.token_bytes(32)).decode()}",
        "POSTGRES_PASSWORD": pg_owner,
        "OMNIDESK_APP_DB_PASSWORD": pg_app,
        "DATABASE_URL": f"postgresql+asyncpg://omnidesk_app:{pg_app}@localhost:5432/omnidesk",
        "DATABASE_SYSTEM_URL": f"postgresql+asyncpg://omnidesk:{pg_owner}@localhost:5432/omnidesk",
    }

    lines = []
    for line in (ROOT / ".env.example").read_text(encoding="utf-8").splitlines():
        key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        if key in values:
            comment = ""
            rest = line.split("=", 1)[1]
            if "#" in rest:
                comment = "  #" + rest.split("#", 1)[1]
            lines.append(f"{key}={values[key]}{comment}")
        else:
            lines.append(line)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote {target} with freshly generated secrets.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
