#!/usr/bin/env python3
"""Move already-stored base64 attachments out of staff/student ``profile`` blobs.

New uploads go to storage from the moment ``STORAGE_PROVIDER`` is set (see
app/profile_files.py). This is for everything uploaded before that: on the live
roster, 177 KB of one 215 KB page of staff was base64 sitting in rows.

Run it AFTER configuring a provider — with ``local`` there is nowhere to move
files to and the script refuses rather than pretending to work.

    STORAGE_PROVIDER=disk STORAGE_DIR=/var/lib/skolar/uploads \
    DATABASE_URL=... python scripts/migrate_profile_files.py --dry-run
    ...then the same without --dry-run.

Safe to re-run: a value that is already a reference rather than a data: URI is
left alone, so an interrupted run resumes instead of duplicating files.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "libs" / "py-common"))
sys.path.insert(0, str(ROOT / "backend" / "erp-service"))

from skolar_common import storage  # noqa: E402


def _rewrite(profile: dict) -> tuple[dict, int, int]:
    """Returns (new_profile, files_moved, bytes_freed)."""
    from app.profile_files import externalize

    before = json.dumps(profile)
    after = externalize(profile)
    moved = before.count("base64,") - json.dumps(after).count("base64,")
    return after, moved, len(before) - len(json.dumps(after))


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="report what would move, write nothing")
    ap.add_argument("--table", choices=["staff", "students", "both"], default="both")
    args = ap.parse_args()

    if not storage.enabled():
        print(f"STORAGE_PROVIDER is '{storage.provider()}' — there is nowhere to move "
              f"files to. Set it to 'disk' or 's3' first.", file=sys.stderr)
        return 2

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL is required.", file=sys.stderr)
        return 2

    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    engine = create_async_engine(url)
    tables = ["staff", "students"] if args.table == "both" else [args.table]
    total_rows = total_files = total_bytes = 0

    async with engine.begin() as conn:
        # The migration crosses every tenant deliberately — it is maintenance on
        # the whole installation, not a request on behalf of one school.
        await conn.execute(text("SET LOCAL app.bypass_rls = 'on'"))
        for table in tables:
            rows = (await conn.execute(text(
                f"SELECT id, profile FROM {table} "
                f"WHERE profile::text LIKE '%base64,%'"
            ))).all()
            print(f"{table}: {len(rows)} row(s) carrying inlined files")

            for row_id, profile in rows:
                if not isinstance(profile, dict):
                    continue
                new_profile, moved, freed = _rewrite(profile)
                if moved <= 0:
                    continue
                total_rows += 1
                total_files += moved
                total_bytes += freed
                print(f"  {table} {row_id}: {moved} file(s), {freed // 1024} KB out of the row")
                if not args.dry_run:
                    await conn.execute(
                        text(f"UPDATE {table} SET profile = :p WHERE id = :i"),
                        {"p": json.dumps(new_profile), "i": row_id},
                    )

    await engine.dispose()
    verb = "would move" if args.dry_run else "moved"
    print(f"\n{verb} {total_files} file(s) out of {total_rows} row(s), "
          f"freeing {total_bytes // 1024} KB of row data")
    if args.dry_run:
        print("(dry run — nothing was written)")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
