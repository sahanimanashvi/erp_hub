#!/usr/bin/env python3
"""Repair a school's timetable so no teacher is booked in two rooms at once.

WHY THIS EXISTS

`seed_full_school.py` used to choose each period's teacher by arithmetic alone
— `pool[(level + day + taught) % len(pool)]` — without asking what any other
section had already booked. Every section of the same level landed on the same
index, so Class 9 A, 9 B and 9 C were handed the same maths teacher for the
same period of the same day. Being deterministic, it produced the same
collision everywhere it ran: on the development database that is 306 moments
where one teacher is in two or more rooms, the worst of them eleven at once.

The seeder is fixed. This repairs the rows it already wrote, for databases that
cannot simply be re-seeded — re-running the seeder also deletes and rewrites
that school's invoices, homework and feedback, and on a live server that is not
an acceptable price for tidying a timetable.

WHAT IT CHANGES, AND WHAT IT WILL NOT TOUCH

Only `timetable_slots`, and only the `subject_id` and `teacher_id` of teaching
rows. The bell schedule is left exactly as it is: every row keeps its section,
day, period number, start and end time, and every break row is left alone. No
row is inserted or deleted, so the shape of the week a school is used to
seeing — when it starts, how long periods run, where lunch falls — survives
untouched.

WHY THE SUBJECT MOVES TOO

Reassigning teachers alone cannot fix this. The seeded week was in lockstep:
the subject wheel was rotated by the day but not by the section, so at Monday's
first bell all 36 sections wanted English at once. No faculty can staff that —
it would need 36 English teachers — which is exactly what forced the same few
people to be handed out over and over. The wheel is therefore re-staggered per
section, which drops the most any one subject is wanted at a single moment
from 36 to 6, and is how a real school builds a week in any case: not every
class does English first period.

Each section keeps the same set of subjects it already had, in the same order.
Only which of them falls at which hour changes.

A period that no qualified teacher can take is left with no teacher rather than
double-booked. Every portal already draws that as "No teacher", and a visible
gap is a truthful thing to show a school; a teacher in five rooms is not.

SAFETY

  * Prints a plan and changes nothing unless `--apply` is passed.
  * Writes the rows it is about to change to a restore file first, as plain
    UPDATE statements — `--backup PATH`, default alongside the run.
  * Verifies after writing, in the same transaction, that no teacher is left
    double-booked anywhere in the school, and rolls the whole thing back if
    any remain.

USAGE

    ./scripts/repair_timetable_clashes.py                      # plan only
    ./scripts/repair_timetable_clashes.py --apply
    ./scripts/repair_timetable_clashes.py --school "Green Valley School"
    ./scripts/repair_timetable_clashes.py --all-schools --apply
"""
from __future__ import annotations

import argparse
import os
import sys
from collections import defaultdict
from datetime import datetime

import psycopg


def connect(url: str) -> psycopg.Connection:
    url = url.replace("postgresql+asyncpg", "postgresql").replace("postgresql+psycopg2", "postgresql")
    return psycopg.connect(url.split("?")[0], connect_timeout=15, autocommit=False)


def clashes_in(rows, key: str = "teacher_id") -> dict[tuple, int]:
    """(teacher, day, start) -> how many sections booked them at that moment.

    `key` picks which assignment to judge: the one stored in the database
    (`teacher_id`) or the one this run proposes (`new_teacher`).
    """
    seen: dict[tuple, int] = defaultdict(int)
    for r in rows:
        who = r.get(key)
        if who is not None and not r["is_break"]:
            seen[(who, r["day_of_week"], r["start_time"])] += 1
    return {k: v for k, v in seen.items() if v > 1}


def load(cur, school) -> list[dict]:
    cur.execute(
        """
        SELECT t.id, t.section_id, t.subject_id, t.teacher_id, t.day_of_week,
               t.period_no, t.start_time, t.end_time,
               COALESCE(t.is_break, false) AS is_break,
               c.level AS level, c.name AS class_name, sec.name AS section_name
          FROM timetable_slots t
          JOIN sections sec ON sec.id = t.section_id
          JOIN classes  c   ON c.id   = sec.class_id
         WHERE t.school_id = %s
         ORDER BY c.level, c.name, sec.name, t.day_of_week, t.period_no
        """,
        (school,),
    )
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def pools_from(rows: list[dict]) -> dict[object, list]:
    """Who can take each subject: whoever already teaches it in this school.

    Employee Subject Mapping would be the better source, but on the databases
    this repairs it is all but empty — five teachers out of eighty-four — and
    the timetable is itself the school's record of who teaches what.
    """
    pool: dict[object, list] = defaultdict(list)
    for r in rows:
        if r["subject_id"] and r["teacher_id"] and not r["is_break"]:
            if r["teacher_id"] not in pool[r["subject_id"]]:
                pool[r["subject_id"]].append(r["teacher_id"])
    for teachers in pool.values():
        teachers.sort(key=str)
    return pool


def shortfall(rows: list[dict], pool: dict[object, list]) -> dict[object, int]:
    """How many more teachers each subject needs to cover its busiest bell.

    Measured against the staggered week, so it must be called after `rebuild`
    has laid the subjects out. Where a subject is wanted by more sections at
    one moment than there are people who teach it, the difference is the
    number of periods that cannot be staffed by anybody — no assignment, however
    clever, can do better, which is why this is worth measuring rather than
    optimising around.
    """
    demand: dict[tuple, int] = defaultdict(int)
    for r in rows:
        subject = r.get("new_subject", r["subject_id"])
        if not r["is_break"] and subject:
            demand[(r["day_of_week"], r["start_time"], subject)] += 1
    short: dict[object, int] = defaultdict(int)
    for (_day, _start, subject), n in demand.items():
        gap = n - len(pool.get(subject, ()))
        if gap > 0:
            short[subject] = max(short[subject], gap)
    return dict(short)


def rebuild(rows: list[dict], pool: dict[object, list]) -> int:
    """Work out the new (subject, teacher) for every teaching row.

    The proposal is written to `new_subject` / `new_teacher`, NEVER over the
    values read from the database. Hiring runs this more than once, and an
    earlier pass that overwrote `subject_id` would make the next pass compare
    its answer against its own previous answer instead of against the stored
    row — so every period already settled in round one would look unchanged
    and would never be written. Returns how many periods ended up with nobody.
    """
    by_section: dict[object, list[dict]] = defaultdict(list)
    for r in rows:
        by_section[r["section_id"]].append(r)
    # Deterministic section order, so two runs agree and a dry run predicts
    # exactly what an --apply will do.
    order = sorted(
        by_section,
        key=lambda s: (by_section[s][0]["level"], by_section[s][0]["class_name"], by_section[s][0]["section_name"]),
    )

    busy: set[tuple] = set()
    unstaffed = 0

    for s_i, section in enumerate(order):
        mine = by_section[section]
        # The subjects this section already has, in the order they first
        # appear. Its curriculum is not this script's business to change.
        wheel: list = []
        for r in mine:
            if r["subject_id"] and not r["is_break"] and r["subject_id"] not in wheel:
                wheel.append(r["subject_id"])
        if not wheel:
            continue

        by_day: dict[int, list[dict]] = defaultdict(list)
        for r in mine:
            if not r["is_break"]:
                by_day[r["day_of_week"]].append(r)

        for day, slots in sorted(by_day.items()):
            # In clock order, so "the next period" means the next bell.
            slots.sort(key=lambda r: (r["start_time"] is None, r["start_time"], r["period_no"]))
            shift = (day + s_i) % len(wheel)
            rotated = wheel[shift:] + wheel[:shift]
            for taught, r in enumerate(slots):
                subject = rotated[taught % len(rotated)]
                candidates = pool.get(subject) or []
                teacher = None
                if candidates:
                    # Start where the load is lightest-but-deterministic, then
                    # walk for the first who is free at this hour.
                    first = (s_i + day + taught) % len(candidates)
                    for step in range(len(candidates)):
                        cand = candidates[(first + step) % len(candidates)]
                        if (cand, day, r["start_time"]) not in busy:
                            teacher = cand
                            busy.add((cand, day, r["start_time"]))
                            break
                if teacher is None:
                    unstaffed += 1
                r["new_subject"], r["new_teacher"] = subject, teacher

    return unstaffed


def diff(rows: list[dict]) -> list[tuple]:
    """The rows whose proposal differs from what is stored, as (id, subject, teacher)."""
    return [
        (r["id"], r["new_subject"], r["new_teacher"])
        for r in rows
        if not r["is_break"]
        and "new_subject" in r
        and (r["new_subject"] != r["subject_id"] or r["new_teacher"] != r["teacher_id"])
    ]


# Plain, common Indian given names and surnames, kept small and fixed so a
# second run hires the same people rather than a fresh set of strangers.
_FIRST = ["Aditi", "Rohan", "Kavya", "Imran", "Neha", "Vikram", "Sneha", "Arjun"]
_LAST = ["Pillai", "Joshi", "Menon", "Qureshi", "Bhat", "Rao", "Sinha", "Kulkarni"]


def hire(cur, school, short: dict[object, int], subject_names: dict, start_seq: int = 1) -> list[tuple]:
    """Create the teachers a school is missing, and return (subject, staff_id).

    Only ever called with `--hire`. The numbers carry an R so they can be told
    from the school's own staff at a glance, and each one's profile names the
    subject they were hired for — which is also what the timetable generator
    reads when it decides who may take a period.
    """
    made = []
    seq = start_seq
    for subject, gap in sorted(short.items(), key=lambda kv: str(subject_names.get(kv[0], ""))):
        name = subject_names.get(subject, "")
        for _ in range(gap):
            emp = f"EMP-R{seq:02d}"
            first, last = _FIRST[(seq - 1) % len(_FIRST)], _LAST[(seq - 1) % len(_LAST)]
            cur.execute(
                """
                INSERT INTO staff (school_id, employee_no, first_name, last_name,
                                   email, phone, designation, status, profile)
                VALUES (%s,%s,%s,%s,%s,%s,'Teacher','active',%s)
                ON CONFLICT (school_id, employee_no) DO UPDATE
                    SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
                        designation = 'Teacher', status = 'active', profile = EXCLUDED.profile
                RETURNING id
                """,
                (school, emp, first, last,
                 f"{first.lower()}.{last.lower()}@greenvalley.edu",
                 f"96{seq + 10000000:08d}",
                 psycopg.types.json.Json({"subjects": [name]} if name else {})),
            )
            made.append((subject, cur.fetchone()[0], emp, f"{first} {last}", name))
            seq += 1
    return made


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--school", default="Green Valley School", help="school name (default: Green Valley School)")
    ap.add_argument("--all-schools", action="store_true", help="every school that has a clash")
    ap.add_argument("--apply", action="store_true", help="write the changes (otherwise plan only)")
    ap.add_argument("--hire", action="store_true",
                    help="also create the few teachers a subject is short of, so no period "
                         "is left empty (without this they are left with no teacher)")
    ap.add_argument("--backup", default=None, help="restore file to write (default: ./timetable-restore-<stamp>.sql)")
    args = ap.parse_args()

    url = os.environ.get("DATABASE_URL", "postgresql://postgres@localhost:5432/skolar")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = args.backup or f"timetable-restore-{stamp}.sql"

    with connect(url) as conn:
        cur = conn.cursor()
        cur.execute("SET LOCAL app.bypass_rls = 'on'")

        if args.all_schools:
            cur.execute("SELECT id, name FROM schools ORDER BY name")
        else:
            cur.execute("SELECT id, name FROM schools WHERE name = %s", (args.school,))
        schools = cur.fetchall()
        if not schools:
            print(f"no school named {args.school!r}", file=sys.stderr)
            return 2

        backup_lines: list[str] = []
        total_changed = total_before = total_after = total_unstaffed = 0

        for school, name in schools:
            rows = load(cur, school)
            teaching = [r for r in rows if not r["is_break"]]
            if not teaching:
                continue
            before = clashes_in(rows)
            if not before and not args.all_schools:
                print(f"{name}: already clean — {len(teaching)} teaching periods, no double-bookings")
                continue
            if not before:
                continue

            pool = pools_from(rows)
            unstaffed = rebuild(rows, pool)

            # The stagger decides which subject falls at which bell, and it does
            # not depend on who is available — so the shortfall measured from
            # this first pass is exactly what hiring has to close, and a second
            # pass with the bigger pools staffs every period.
            hired = []
            if args.hire and unstaffed:
                cur.execute("SELECT id, name FROM subjects WHERE school_id = %s", (school,))
                subject_names = dict(cur.fetchall())
                # Repeated, not a single pass. One round of hiring closes the
                # shortfall each subject has on its own, but teachers take more
                # than one subject: a teacher in both the English and the Hindi
                # pool who is claimed by English at nine o'clock leaves Hindi a
                # person short at nine o'clock, and that only shows up once the
                # first round has been dealt. Each round re-measures against
                # the pools as they now stand and stops when the week is fully
                # staffed or an extra teacher no longer helps.
                for _round in range(6):
                    short = shortfall(rows, pool)
                    if not short:
                        break
                    if args.apply:
                        made = hire(cur, school, short, subject_names, len(hired) + 1)
                    else:
                        # Nothing is written on a dry run, so the extra staff are
                        # stood in with placeholder ids purely to show what the
                        # week would look like once they exist.
                        made = [(subj, f"pending-{subj}-{len(hired)}-{i}", "(dry run)", "",
                                 subject_names.get(subj, ""))
                                for subj, gap in short.items() for i in range(gap)]
                    for subject, staff_id, *_rest in made:
                        pool.setdefault(subject, []).append(staff_id)
                    hired += made
                    before_this = unstaffed
                    unstaffed = rebuild(rows, pool)
                    if unstaffed == 0 or unstaffed >= before_this:
                        break

            changes = diff(rows)
            after = clashes_in(rows, "new_teacher")

            print(f"\n{name}")
            print(f"  teaching periods          : {len(teaching)}")
            print(f"  over-booked moments before: {len(before)}  (worst {max(before.values())} rooms at once)")
            print(f"  over-booked moments after : {len(after)}")
            print(f"  periods left with nobody  : {unstaffed}")
            print(f"  rows to update            : {len(changes)}")
            if hired:
                print(f"  teachers {'hired' if args.apply else 'that would be hired'}"
                      f"{'':<10}: {len(hired)}")
                for _subj, _sid, emp, nm, sub_name in hired:
                    print(f"      {emp or '(dry run)':<10} {nm or '':<20} {sub_name}")

            total_changed += len(changes)
            total_before += len(before)
            total_after += len(after)
            total_unstaffed += unstaffed

            if args.apply:
                # The restore file is built from a fresh read rather than from
                # `rows`, so what it promises to put back is what the database
                # actually holds this instant — not what this process believes
                # it read a moment ago.
                cur.execute(
                    "SELECT id, subject_id, teacher_id FROM timetable_slots "
                    "WHERE id = ANY(%s)",
                    ([c[0] for c in changes],),
                )
                for sid, subj, teach in cur.fetchall():
                    backup_lines.append(
                        f"UPDATE timetable_slots SET subject_id = "
                        f"{'NULL' if subj is None else repr(str(subj))}, teacher_id = "
                        f"{'NULL' if teach is None else repr(str(teach))} WHERE id = {str(sid)!r};"
                    )
                cur.executemany(
                    "UPDATE timetable_slots SET subject_id = %s, teacher_id = %s WHERE id = %s",
                    [(subj, teach, sid) for sid, subj, teach in changes],
                )

        if not args.apply:
            print(f"\nPLAN ONLY — nothing written. {total_changed} rows would change, "
                  f"{total_before} over-booked moments would become {total_after}, "
                  f"{total_unstaffed} periods would be left with no teacher.")
            print("Re-run with --apply to write it.")
            conn.rollback()
            return 0

        # Re-read from the database and check what is actually there now,
        # rather than trusting the plan that was just applied.
        remaining = 0
        for school, name in schools:
            remaining += len(clashes_in(load(cur, school)))
        if remaining:
            conn.rollback()
            print(f"\nROLLED BACK — {remaining} double-bookings would still remain.", file=sys.stderr)
            return 1

        with open(backup_path, "w", encoding="utf-8") as fh:
            fh.write(f"-- Timetable before repair_timetable_clashes.py, {stamp}\n")
            fh.write("-- Restores subject_id/teacher_id for every row the repair changed.\n")
            fh.write("BEGIN;\nSET LOCAL app.bypass_rls = 'on';\n")
            fh.write("\n".join(backup_lines))
            fh.write("\nCOMMIT;\n")

        conn.commit()
        print(f"\nAPPLIED — {total_changed} rows updated, 0 double-bookings remain, "
              f"{total_unstaffed} periods left with no teacher.")
        print(f"Restore file: {backup_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
