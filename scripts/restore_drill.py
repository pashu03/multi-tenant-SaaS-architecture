#!/usr/bin/env python3
"""Restore drill: prove a backup restores, without touching the live database.

    python scripts/restore_drill.py                         # newest backup in backups/
    python scripts/restore_drill.py backups/omnidesk-20261201T110000Z

Steps: verify checksums -> create a scratch database -> pg_restore into it -> compare the migration
revision, every table's row count and the number of RLS-protected tables with the manifest -> unpack the
file archive into a temporary folder and count files -> drop the scratch database. Prints the time taken
(your restore-time baseline). Exit code 0 only if everything matches.

A real restore follows the same commands against the target database: see docs/OPERATIONS.md.
"""

# Operator script: it runs docker/pg tools by design (S603/S607).
# ruff: noqa: S603, S607

from __future__ import annotations

import json
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backup import ROOT, env_value, psql, sha256, table_counts


def main() -> int:
    if len(sys.argv) > 1:
        source = Path(sys.argv[1])
    else:
        candidates = sorted(p for p in (ROOT / "backups").glob("omnidesk-*") if p.is_dir())
        if not candidates:
            print("No backups found. Run: python scripts/backup.py", file=sys.stderr)
            return 1
        source = candidates[-1]
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    user = env_value("POSTGRES_USER", "omnidesk")
    problems: list[str] = []
    started = time.perf_counter()
    print(f"restore drill for {source.name} (revision {manifest['alembic_revision']})")

    for name, meta in manifest["files"].items():
        if sha256(source / name) != meta["sha256"]:
            problems.append(f"checksum mismatch: {name}")
    if problems:
        print("\n".join(problems))
        return 1
    print("  checksums ok")

    scratch = f"omnidesk_restore_drill_{int(time.time())}"
    psql("postgres", user, f'CREATE DATABASE "{scratch}"')
    try:
        dump = (source / "database.dump").read_bytes()
        result = subprocess.run(["docker", "compose", "exec", "-T", "postgres", "pg_restore", "-U", user, "-d", scratch,
                                 "--exit-on-error", "--no-password"], cwd=ROOT, input=dump, capture_output=True)
        if result.returncode != 0:
            problems.append(f"pg_restore failed: {result.stderr.decode()[:500]}")
        else:
            restore_seconds = time.perf_counter() - started
            print(f"  database restored in {restore_seconds:.1f} s")
            revision = psql(scratch, user, "SELECT version_num FROM alembic_version")
            if revision != manifest["alembic_revision"]:
                problems.append(f"revision {revision} != {manifest['alembic_revision']}")
            restored = table_counts(scratch, user)
            for table, expected in manifest["row_counts"].items():
                if restored.get(table) != expected:
                    problems.append(f"{table}: {restored.get(table)} rows, expected {expected}")
            print(f"  {len(restored)} tables, {sum(restored.values())} rows compared")
            rls = int(psql(scratch, user, "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON "
                                          "n.oid=c.relnamespace WHERE n.nspname='public' AND c.relrowsecurity"))
            if rls != manifest["rls_tables"]:
                problems.append(f"RLS enabled on {rls} tables, expected {manifest['rls_tables']}")
            else:
                print(f"  row-level security on {rls} tables")
    finally:
        psql("postgres", user, f'DROP DATABASE IF EXISTS "{scratch}" WITH (FORCE)')

    with tempfile.TemporaryDirectory() as tmp, tarfile.open(source / "storage.tar.gz") as tar:
        tar.extractall(tmp, filter="data")
        count = sum(1 for p in Path(tmp).rglob("*") if p.is_file())
    expected_files = manifest["files"]["storage.tar.gz"]["file_count"]
    if count != expected_files:
        problems.append(f"{count} files restored, expected {expected_files}")
    else:
        print(f"  {count} stored file(s) restored")

    total = time.perf_counter() - started
    if problems:
        print("RESTORE DRILL FAILED:\n  " + "\n  ".join(problems))
        return 1
    print(f"RESTORE DRILL PASSED in {total:.1f} s (scratch database dropped)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
