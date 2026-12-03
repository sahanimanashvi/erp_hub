"""Renumber timetable_slots.day_of_week onto the 0=Monday convention the app reads.

``models.py`` documents the column as ``0=Mon..6=Sun`` and every portal renders
against that: the student, parent, teacher and principal timetables all index
Monday at 0, and the principal's editor writes ``DAYS.indexOf(day)`` with
``DAYS[0] == "Monday"``.

The seed scripts wrote 1..5 for Mon..Fri — the JavaScript ``getDay()``
convention, one higher than the column's own. Nothing in the app compensated, so
every stored period rendered one day late:

  * the Monday column was entirely empty,
  * Friday's periods appeared under Saturday, a day these schools do not teach,
  * the dashboard's "Today's Schedule" said "No classes scheduled today" and
    "Classes Today: 0" every Monday for a student with seven periods.

The independent anchor is the schools' own attendance: marks fall Mon-Fri and
never on Saturday or Sunday, so a week occupying 1..5 with nothing at 0 is
Monday-to-Friday stored one too high, not a school that starts on Tuesday.

Only rows that actually look 1-based are touched. A school is migrated when its
slots occupy 1..6 with NOTHING at 0 — the exact signature of the bad seed. A
school that already has a slot on day 0 is either correct or hand-edited and is
left alone. Re-running is a no-op: after the first pass every migrated school
has rows at 0, so it no longer matches.

Revision ID: 0040_tt_day_zero_based
Revises: 0039_ai_grading
Create Date: 2026-09-08
"""
from alembic import op
from sqlalchemy import text

revision = "0040_tt_day_zero_based"
down_revision = "0039_ai_grading"
branch_labels = None
depends_on = None


def _schools(conn, *, low: int, high: int) -> list[str]:
    """Schools whose slots sit wholly inside [low, high].

    Evaluated ONCE and held, because the shift itself changes the answer: as
    soon as the first UPDATE lands a row on day 0, a school no longer matches
    ``MIN(day_of_week) >= 1`` and every later UPDATE would skip it, leaving the
    week half-shifted. Per school rather than globally, so one tenant seeded
    correctly is not moved because another was not.
    """
    rows = conn.execute(
        text(
            """
            SELECT school_id
              FROM timetable_slots
             GROUP BY school_id
            HAVING MIN(day_of_week) >= :low AND MAX(day_of_week) <= :high
            """
        ),
        {"low": low, "high": high},
    ).all()
    return [str(r[0]) for r in rows]


def _shift(conn, school_ids: list[str], days: range, delta: int) -> None:
    """Move each listed day by ``delta`` for the given schools.

    ``day_of_week`` is part of uq_slot_section_day_period
    (section_id, day_of_week, period_no), so the order matters: the target value
    has to be vacant when a row lands on it. Shifting DOWN walks the days
    ascending (1 -> 0 first, freeing 1); shifting UP walks them descending.
    ``days`` is passed already in the right order.
    """
    for day in days:
        conn.execute(
            text(
                """
                UPDATE timetable_slots
                   SET day_of_week = :new
                 WHERE day_of_week = :old
                   AND school_id = ANY(:ids)
                """
            ),
            {"new": day + delta, "old": day, "ids": school_ids},
        )


def upgrade() -> None:
    conn = op.get_bind()
    ids = _schools(conn, low=1, high=6)
    if not ids:
        return
    # Ascending: 1->0 clears day 1 before 2->1 needs it.
    _shift(conn, ids, range(1, 7), -1)


def downgrade() -> None:
    conn = op.get_bind()
    ids = _schools(conn, low=0, high=5)
    if not ids:
        return
    # Descending: 5->6 clears day 5 before 4->5 needs it.
    _shift(conn, ids, range(5, -1, -1), +1)
