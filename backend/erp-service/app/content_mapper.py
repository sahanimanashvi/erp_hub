"""Map a school's subjects onto the content bank, from the command line.

    cd ERP_SMS/backend/erp-service
    python -m app.content_mapper --school "Green Valley School"            # say what it would do
    python -m app.content_mapper --school "Green Valley School" --apply
    python -m app.content_mapper --school "Green Valley School" --tidy --apply

What the principal's screen does, for an operator setting a school up or fixing
one in bulk. It matches through the bank itself (app.content_bank -> HTTP to
content-service), so there is one matching implementation and the CLI cannot
drift from the screen. **The backend must be running** for that reason.

It applies only what the bank matched *exactly*, by an alias. A near match is
printed and left alone: a guessed mapping shows a class another subject's
syllabus, and the screen exists so a person confirms those.

``--tidy`` additionally removes per-class subject rows that duplicate nothing
and shadow everything: a school that keeps one subject list for the whole school
(``class_id IS NULL``) but also has stray per-class rows shows only the strays,
because a class with its own subjects does not inherit the school-wide list.
It refuses to remove a row anything still points at.
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from skolar_common.database import enter_platform_scope
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app import content_bank
from app.api.routes.content_context import class_level
from app.settings import get_settings

# Where a stray per-class subject may still be referenced. Dropping a row out
# from under one of these is not tidying.
_REFERENCES = ("teaching_assignments", "timetable_slots", "exam_papers",
               "homework_tasks", "online_exams", "period_attendance")


class _Class:
    """Just enough of a class for class_level()."""

    def __init__(self, name: str, level: int | None) -> None:
        self.name, self.level = name, level


async def _school(conn, name: str) -> tuple[str, str | None]:
    row = (await conn.execute(text(
        "SELECT id, board FROM schools WHERE name = :n"), {"n": name})).first()
    if row is None:
        raise SystemExit(f"no school called {name!r}")
    return str(row.id), row.board


async def tidy(conn, school_id: str, *, apply: bool) -> int:
    """Remove per-class subject rows that shadow a school-wide list."""
    wide = (await conn.execute(text(
        "SELECT count(*) FROM subjects WHERE school_id = CAST(:s AS uuid) AND class_id IS NULL"),
        {"s": school_id})).scalar_one()
    if not wide:
        print("  tidy: this school has no school-wide subjects; nothing to shadow")
        return 0
    rows = (await conn.execute(text(
        "SELECT s.id, s.name, c.name AS class_name FROM subjects s "
        "JOIN classes c ON c.id = s.class_id "
        "WHERE s.school_id = CAST(:s AS uuid) AND s.class_id IS NOT NULL ORDER BY c.level, s.name"),
        {"s": school_id})).all()
    if not rows:
        return 0
    keep: set[str] = set()
    for table in _REFERENCES:
        used = (await conn.execute(text(
            f"SELECT DISTINCT subject_id FROM {table} WHERE subject_id = ANY(:ids)"),
            {"ids": [str(r.id) for r in rows]})).all()
        keep |= {str(u.subject_id) for u in used}
    doomed = [r for r in rows if str(r.id) not in keep]
    print(f"  tidy: {len(rows)} per-class rows shadow {wide} school-wide subjects; "
          f"{len(doomed)} unreferenced, {len(rows) - len(doomed)} still in use")
    for r in doomed[:6]:
        print(f"    - {r.class_name} · {r.name}")
    if len(doomed) > 6:
        print(f"    … and {len(doomed) - 6} more")
    if apply and doomed:
        await conn.execute(text("DELETE FROM subjects WHERE id = ANY(:ids)"),
                           {"ids": [str(r.id) for r in doomed]})
    return len(doomed)


async def run(school_name: str, *, apply: bool, do_tidy: bool) -> int:
    url = get_settings().database_url
    engine = create_async_engine(url)
    try:
        async with engine.begin() as conn:
            await enter_platform_scope(conn)
            school_id, board = await _school(conn, school_name)
            print(f"{school_name}: board {board or '(not set)'}")
            if not board:
                print("  no board set, so nothing can be matched. Set one first.")
                return 1

            if do_tidy:
                await tidy(conn, school_id, apply=apply)

            classes = {str(r.id): _Class(r.name, r.level) for r in (await conn.execute(text(
                "SELECT id, name, level FROM classes WHERE school_id = CAST(:s AS uuid)"),
                {"s": school_id})).all()}
            levels = {cid: class_level(c) for cid, c in classes.items()}
            any_level = next((v for v in levels.values() if v), None)

            subjects = (await conn.execute(text(
                "SELECT id, name, class_id, content_offering, content_subject FROM subjects "
                "WHERE school_id = CAST(:s AS uuid) ORDER BY class_id NULLS FIRST, sort_order, name"),
                {"s": school_id})).all()

            asks, rows = [], []
            for s in subjects:
                level = levels.get(str(s.class_id)) if s.class_id else any_level
                if not level:
                    continue
                asks.append({"key": str(len(asks)), "class_level": level, "name": s.name})
                rows.append(s)
            if not asks:
                print("  no class could be matched to a grade (1-12); nothing to do")
                return 0

            matched = await content_bank.match_subjects(board=board, items=asks)
            if matched is None:
                print("  the content bank could not be reached. Is the backend running on :8000?",
                      file=sys.stderr)
                return 1

            applied = skipped = already = 0
            for s, result in zip(rows, matched["matches"]):
                scope = "school-wide" if s.class_id is None else classes[str(s.class_id)].name
                if result["confidence"] != "exact" or not result["subject"]:
                    if result["confidence"] == "fuzzy":
                        print(f"  ? {scope:<14} {s.name:<24} looks like {result['subject']}"
                              " — left for a person to confirm")
                        skipped += 1
                    continue
                # A school-wide row is shared by every class, so it stores the
                # subject code and the offering is composed per class later.
                offering = None if s.class_id is None else result["offering"]
                code = result["subject"] if s.class_id is None else None
                if s.class_id is not None and not offering:
                    print(f"  - {scope:<14} {s.name:<24} {result['subject']}"
                          f" is not in the bank for this class")
                    skipped += 1
                    continue
                if (s.content_offering, s.content_subject) == (offering, code):
                    already += 1
                    continue
                print(f"  + {scope:<14} {s.name:<24} -> {offering or code}")
                if apply:
                    await conn.execute(text(
                        "UPDATE subjects SET content_offering = :o, content_subject = :c "
                        "WHERE id = :i"), {"o": offering, "c": code, "i": str(s.id)})
                applied += 1

            print(f"\n  {applied} mapped, {already} already right, {skipped} left for a person")
            if not apply:
                print("  (dry run — pass --apply to write)")
                raise _Rollback
    except _Rollback:
        pass
    finally:
        await engine.dispose()
    return 0


class _Rollback(Exception):
    """Ends the transaction without committing (the default dry run)."""


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--school", required=True, help="the school's name, exactly")
    ap.add_argument("--apply", action="store_true", help="write (default: say what would change)")
    ap.add_argument("--tidy", action="store_true",
                    help="also remove unreferenced per-class subjects that shadow a school-wide list")
    args = ap.parse_args()
    sys.exit(asyncio.run(run(args.school, apply=args.apply, do_tidy=args.tidy)))
