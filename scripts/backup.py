#!/usr/bin/env python3
"""Back up OmniDesk: PostgreSQL (pg_dump custom format) + uploaded files, with a verifiable manifest.

    python scripts/backup.py                    # -> backups/omnidesk-<UTC timestamp>/
    python scripts/backup.py --out /mnt/backups --keep 14

Runs pg_dump inside the `postgres` compose service, so no local PostgreSQL tools are needed. Uploaded
knowledge-base files are archived from STORAGE_DIR (from source: <repo>/data/storage) or, with
--storage-volume, from the `storage` Docker volume used by `docker compose --profile app`.
The manifest records row counts, the migration revision and SHA-256 checksums; `restore_drill.py`
uses it to prove the backup restores correctly. Store backups off the host and encrypted.
"""

# Operator script: it runs docker/pg tools by design (S603/S607); table names come from pg_tables (S608).
# ruff: noqa: S603, S607, S608

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tarfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def env_value(name: str, default: str) -> str:
    env = ROOT / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith(f"{name}="):
                return line.split("=", 1)[1].split("#", 1)[0].strip() or default
    return default


def compose(*args: str, stdout=None, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", "compose", *args], cwd=ROOT, stdout=stdout or subprocess.PIPE,
                          stderr=subprocess.PIPE, check=check)


def psql(db: str, user: str, sql: str) -> str:
    out = compose("exec", "-T", "postgres", "psql", "-U", user, "-d", db, "-At", "-v", "ON_ERROR_STOP=1", "-c", sql)
    return out.stdout.decode().strip()


def table_counts(db: str, user: str) -> dict[str, int]:
    tables = psql(db, user, "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1").split()
    if not tables:
        return {}
    sql = " UNION ALL ".join(f"SELECT '{t}', count(*) FROM public.\"{t}\"" for t in tables)
    return {name: int(n) for name, n in (line.split("|") for line in psql(db, user, sql).splitlines())}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default=str(ROOT / "backups"))
    parser.add_argument("--keep", type=int, default=0, help="keep only the newest N backups (0 = keep all)")
    parser.add_argument("--storage-dir", default=env_value("STORAGE_DIR", str(ROOT / "data" / "storage")))
    parser.add_argument("--storage-volume", action="store_true", help="archive the `storage` Docker volume instead")
    args = parser.parse_args()

    user, db = env_value("POSTGRES_USER", "omnidesk"), env_value("POSTGRES_DB", "omnidesk")
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    target = Path(args.out) / f"omnidesk-{stamp}"
    target.mkdir(parents=True, exist_ok=False)
    started = datetime.now(UTC)

    dump = target / "database.dump"
    with dump.open("wb") as fh:
        result = subprocess.run(["docker", "compose", "exec", "-T", "postgres", "pg_dump", "-U", user, "-d", db,
                                 "--format=custom", "--compress=6", "--no-password"], cwd=ROOT, stdout=fh,
                                stderr=subprocess.PIPE)
    if result.returncode != 0:
        print(f"pg_dump failed: {result.stderr.decode()}", file=sys.stderr)
        return 1

    files = target / "storage.tar.gz"
    file_count = 0
    if args.storage_volume:
        project = env_value("COMPOSE_PROJECT_NAME", "omnidesk")
        subprocess.run(["docker", "run", "--rm", "-v", f"{project}_storage:/data:ro", "-v", f"{target}:/backup",
                        "alpine:3.22", "tar", "czf", "/backup/storage.tar.gz", "-C", "/data", "."], check=True)
        with tarfile.open(files) as tar:
            file_count = sum(1 for m in tar.getmembers() if m.isfile())
    else:
        storage = Path(args.storage_dir)
        with tarfile.open(files, "w:gz") as tar:
            if storage.exists():
                for path in sorted(storage.rglob("*")):
                    if path.is_file():
                        tar.add(path, arcname=str(path.relative_to(storage)))
                        file_count += 1

    manifest = {
        "created_at": started.isoformat(), "database": db,
        "alembic_revision": psql(db, user, "SELECT version_num FROM alembic_version"),
        "postgres_version": psql(db, user, "SHOW server_version"),
        "row_counts": table_counts(db, user),
        "rls_tables": int(psql(db, user, "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                                         "WHERE n.nspname='public' AND c.relrowsecurity")),
        "files": {"database.dump": {"sha256": sha256(dump), "bytes": dump.stat().st_size},
                  "storage.tar.gz": {"sha256": sha256(files), "bytes": files.stat().st_size,
                                     "file_count": file_count}},
        "duration_seconds": round((datetime.now(UTC) - started).total_seconds(), 2),
    }
    (target / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    if args.keep > 0:
        backups = sorted(p for p in Path(args.out).glob("omnidesk-*") if p.is_dir())
        for old in backups[:-args.keep]:
            shutil.rmtree(old)
    rows = sum(manifest["row_counts"].values())
    print(f"backup written to {target}")
    size_mb = manifest["files"]["database.dump"]["bytes"] / 1e6
    print(f"  database: {size_mb:.1f} MB, {len(manifest['row_counts'])} tables, {rows} rows, "
          f"revision {manifest['alembic_revision']}")
    print(f"  files:    {file_count} file(s), {manifest['files']['storage.tar.gz']['bytes'] / 1e6:.1f} MB")
    print(f"  took {manifest['duration_seconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
