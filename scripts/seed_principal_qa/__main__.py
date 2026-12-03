"""Run every principal-QA fixture module against one school.

    DATABASE_URL=postgresql://skolar:<pw>@host:5432/skolar \\
        .venv/bin/python -m scripts.seed_principal_qa [--school green-valley]

Runs as the database superuser (the modules set ``school_id`` on every row, so
RLS is not relied on). Each module is idempotent; re-running is safe.
"""
from __future__ import annotations

import argparse
import importlib
import os
import pkgutil
import sys

import psycopg


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--school", default="green-valley", help="school slug")
    ap.add_argument("--only", default=None, help="comma-separated module names to run")
    args = ap.parse_args()
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        print("DATABASE_URL is required", file=sys.stderr)
        return 2
    dsn = dsn.replace("postgresql+asyncpg://", "postgresql://")
    with psycopg.connect(dsn) as conn:
        row = conn.execute("SELECT id FROM schools WHERE slug = %s", (args.school,)).fetchone()
        if row is None:
            print(f"no school with slug {args.school!r}", file=sys.stderr)
            return 1
        school_id = str(row[0])
        pkg = sys.modules[__package__]
        names = sorted(m.name for m in pkgutil.iter_modules(pkg.__path__) if not m.name.startswith("_"))
        if args.only:
            names = [n for n in names if n in set(args.only.split(","))]
        for name in names:
            mod = importlib.import_module(f"{__package__}.{name}")
            print(f"-- {name}")
            mod.run(conn, school_id)
            conn.commit()
    print("done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
