"""What every academics sub-step reads: sessions, sections, who was enrolled
where and when, the teachers, and each pupil's lasting traits.

A pupil's *ability*, *diligence* and *attendance habit* are drawn once from
their student id, so the same child is a strong mathematician in 2024-25 and
2026-27, hands homework in on time in every year, and is the one who misses a
week each monsoon - their record reads as one person's.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date

from ctx import Ctx
from demo import STAGE_SUBJECTS, SUBJECT_NAME, section_subjects, stage_of
from s01_structure import sections_by_year


@dataclass
class Enr:
    student_id: object
    year: str
    section_id: object
    enrolled_on: date
    left_on: date | None
    status: str
    adm: str
    name: str


@dataclass
class Model:
    ctx: Ctx
    sections: dict = field(default_factory=dict)       # id -> section info
    by_year: dict = field(default_factory=dict)        # year -> {(class, letter): info}
    enrollments: list = field(default_factory=list)
    by_section: dict = field(default_factory=dict)     # section id -> [Enr]
    subject: dict = field(default_factory=dict)        # code -> id
    staff: dict = field(default_factory=dict)          # id -> info
    teaching: dict = field(default_factory=dict)       # (section id, code) -> staff id (filled by s30_teaching)
    attendance: dict = field(default_factory=dict)     # student id -> {date: status} (filled by s30_attendance)

    # ── traits ─────────────────────────────────────────────────────────────────
    def ability(self, sid) -> float:
        return _gauss(self.ctx, f"ability:{sid}")

    def strength(self, sid, code: str) -> float:
        return _gauss(self.ctx, f"strength:{sid}:{code}") * 0.6

    def diligence(self, sid) -> float:
        """0..1: how reliably homework comes in; correlated with ability."""
        z = 0.6 * self.ability(sid) + 0.8 * _gauss(self.ctx, f"diligence:{sid}")
        return 1 / (1 + math.exp(-z))

    # ── lookups ────────────────────────────────────────────────────────────────
    def roster(self, section_id, d: date) -> list[Enr]:
        """Who was on the section's register on day ``d``."""
        return [e for e in self.by_section.get(section_id, [])
                if e.enrolled_on <= d and (e.left_on is None or d < e.left_on or
                                           (e.status != "promoted" and d <= e.left_on))]

    def subjects_of(self, section_id) -> list[str]:
        s = self.sections[section_id]
        return section_subjects(s["stage"], s["letter"]) if section_subjects else STAGE_SUBJECTS[s["stage"]]

    def employed(self, staff_id, d: date) -> bool:
        st = self.staff[staff_id]
        if st["joining"] and st["joining"] > d:
            return False
        if st["leaving"] and st["leaving"] < d:
            return False
        return True

    def user_of(self, staff_id):
        return self.staff.get(staff_id, {}).get("user_id") if staff_id else None


def _gauss(ctx: Ctx, topic: str) -> float:
    return ctx.rng(topic).gauss(0, 1)


def _date(v) -> date | None:
    if not v:
        return None
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def load(ctx: Ctx) -> Model:
    m = Model(ctx)
    m.by_year = sections_by_year(ctx)
    for year, secs in m.by_year.items():
        for (cname, letter), s in secs.items():
            m.sections[s["id"]] = {"id": s["id"], "year": year, "class": cname, "letter": letter,
                                   "level": s["level"], "class_id": s["class_id"], "stream": s["stream"],
                                   "stage": stage_of(s["level"]) if cname not in ("Nursery", "LKG", "UKG")
                                   else "pre_primary"}
    for r in ctx.dicts("""
            SELECT e.student_id, y.name AS year, e.section_id, e.enrolled_on, e.left_on, e.status,
                   s.admission_no AS adm, s.first_name || coalesce(' ' || s.last_name, '') AS name
              FROM student_enrollments e JOIN academic_years y ON y.id=e.academic_year_id
              JOIN students s ON s.id=e.student_id
             WHERE e.school_id=%s AND s.admission_no NOT LIKE 'QA%%' AND e.section_id IS NOT NULL
               AND e.status <> 'cancelled'
             ORDER BY s.admission_no, y.name""", (ctx.school,)):
        if r["section_id"] not in m.sections:
            continue
        yr = ctx.year(r["year"])
        e = Enr(r["student_id"], r["year"], r["section_id"], r["enrolled_on"] or yr.start, r["left_on"],
                r["status"], r["adm"], r["name"])
        m.enrollments.append(e)
        m.by_section.setdefault(e.section_id, []).append(e)
    for code, sid in ctx.all("""SELECT code, id FROM subjects WHERE school_id=%s AND academic_year_id IS NULL
                                 AND class_id IS NULL""", (ctx.school,)):
        m.subject[code] = sid
    for r in ctx.dicts("""SELECT id, employee_no, first_name || coalesce(' ' || last_name,'') AS name,
                                 designation, user_id, status, profile->>'joiningDate' AS joining,
                                 profile->'leaving'->>'date' AS leaving
                            FROM staff WHERE school_id=%s AND employee_no NOT LIKE 'QA%%'
                           ORDER BY employee_no""", (ctx.school,)):
        m.staff[r["id"]] = {**r, "joining": _date(r["joining"]), "leaving": _date(r["leaving"])}
    return m


def teachers_for(m: Model, code: str) -> list:
    """Staff whose designation names the subject (demo: 'Teacher — Mathematics')."""
    name = SUBJECT_NAME[code].lower()
    return sorted((sid for sid, s in m.staff.items() if (s["designation"] or "").lower().endswith(name)),
                  key=lambda sid: m.staff[sid]["employee_no"])


def drop_unwritten(ctx: Ctx, table: str, parent_col: str, parents: list, kept: list[tuple]) -> int:
    """Delete ``table`` rows under the seed's ``parents`` whose (parent, student) pair
    this run did not write. Only seed-made rows: the seed stamps whole minutes, the
    app stamps microseconds, so a row a real pupil submitted is never touched."""
    cur = ctx.cur
    cur.execute("CREATE TEMP TABLE _keep (p uuid, s uuid) ON COMMIT DROP")
    with cur.copy("COPY _keep (p, s) FROM STDIN") as cp:
        for p, s in kept:
            cp.write_row((p, s))
    cur.execute(f"""
        DELETE FROM {table} t
         WHERE t.{parent_col} = ANY(%s) AND date_trunc('minute', t.created_at) = t.created_at
           AND NOT EXISTS (SELECT 1 FROM _keep k WHERE k.p = t.{parent_col} AND k.s = t.student_id)""",
                (list(parents),))
    n = cur.rowcount
    cur.execute("DROP TABLE _keep")
    return n
