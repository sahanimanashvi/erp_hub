"""Every pupil's story since April 2024: the classes they moved up through, the
batches that passed out, the children who left, and their families.

The current roster (demo_school.py's 360, one enrollment each in 2026-27) is the
end of the story. Working back from it:

* most pupils were here last year one class lower, and the year before that two
  lower, each past year closed as "promoted" the way the Promote screen leaves it
  (enrollments.py:557-709: new row active, old row promoted with left_on);
* some joined this session or last (new admissions, a few mid-year), so they have
  fewer rows, and an admission date to match;
* pupils who were here before April 2024 came over in the data migration with
  their original admission date (orig_admission_date) from years earlier.

Then the people the current roster cannot show:

* two Class 12 batches that passed out (March 2025 and March 2026): status
  graduated, last enrollment completed;
* children who left after Class 10 for a PU college - common in Bengaluru;
* transfers at the end of a year and in the middle of one (including three this
  session), and a couple of withdrawals.

Families: a father and a mother for everyone, real-looking names, occupations and
phone numbers; brothers and sisters share one set of guardian rows, as the
Add Sibling flow does (student_guardians is the link, guardians the person).
Every student gets the profile the Admission form writes (people_data.py).

Owned rows: students whose admission number is ADM-<year>-<5 digits> (created
here), and guardians whose e-mail is father./mother.<admission no>@example.com.
"""
from __future__ import annotations

from datetime import date, timedelta

import people_data as P
from ctx import Ctx, Jsonb
from demo import (BOYS, CLASS_AGE, birth_date, CLASS_ORDER, GIRLS, PARENT_CHILDREN, STUDENT_LOGINS, SURNAMES, THREE_SECTIONS)
from s01_structure import letters_for, sections_by_year

DEMO_ADM = r"^ADM-[A-Z0-9]{2,3}-[A-C]-[0-9]{2}$"
GO_LIVE = date(2024, 3, 22)          # the day the old records were imported
STREAM_LETTER = {"Science": "A", "Commerce": "B"}


def letters_of(cname: str, session: str | None = None) -> list[str]:
    if session is None:
        return ["A", "B", "C"] if cname in THREE_SECTIONS else ["A", "B"]
    return letters_for(session, cname)


class Story:
    """One pupil: who they are and a (session -> placement) history."""

    def __init__(self, **kw):
        self.__dict__.update(kw)
        self.rows: list[dict] = []        # [{year, class, letter, status, enrolled_on, left_on}]


def run(ctx: Ctx) -> None:
    rng = ctx.rng("students")
    secs = sections_by_year(ctx)
    yname = [y.name for y in ctx.years]
    y24, y25, y26 = ctx.years
    houses = [r[0] for r in ctx.all("SELECT id FROM houses WHERE school_id=%s ORDER BY name", (ctx.school,))]
    # Names already taken - by anyone except the pupils this step creates, so a
    # re-run draws the same names for them again.
    used = {(a, b) for a, b in ctx.all("""SELECT first_name, coalesce(last_name,'') FROM students
                                           WHERE school_id=%s AND admission_no !~ '^ADM-20[0-9]{2}-[0-9]{5}$'""",
                                       (ctx.school,))}

    def new_name(gender: str, prng) -> tuple[str, str]:
        pool = BOYS if gender == "male" else GIRLS
        for _ in range(400):
            n = (prng.choice(pool), prng.choice(SURNAMES))
            if n not in used:
                used.add(n)
                return n
        return prng.choice(pool), prng.choice(SURNAMES)

    # ── 1. the current roster, worked backwards ─────────────────────────────────
    stories: list[Story] = []
    for r in ctx.dicts("""
            SELECT s.id, s.admission_no AS adm, s.first_name AS first, coalesce(s.last_name,'') AS last,
                   s.gender, s.date_of_birth AS dob, c.name AS class, sec.name AS letter, e.house_id, e.id AS enr,
                   e.roll_no
              FROM students s JOIN student_enrollments e ON e.student_id=s.id AND e.is_current
              JOIN sections sec ON sec.id=e.section_id JOIN classes c ON c.id=sec.class_id
             WHERE s.school_id=%s AND e.academic_year_id=%s AND s.admission_no ~ %s
             ORDER BY s.admission_no""", (ctx.school, y26.id, DEMO_ADM)):
        st = Story(**r, extra=False)
        ci = CLASS_ORDER.index(st.cls if hasattr(st, "cls") else r["class"])
        st.cls = r["class"]
        p = ctx.rng(f"join:{st.adm}").random()
        p_new26 = {0: 1.0, 3: 0.25, 13: 0.35}.get(ci, 0.09)
        p_new25 = {1: 1.0, 4: 0.22, 14: 0.15}.get(ci, 0.08)
        if p < p_new26:
            joined = 2026
        elif p < p_new26 + p_new25 or ci < 2:
            joined = 2025
        else:
            joined = 2024
        _place_current(ctx, st, ci, joined)
        stories.append(st)

    # ── 2. the people who are no longer here ───────────────────────────────────
    seq = {}

    def adm_for(year: int) -> str:
        seq[year] = seq.get(year, 100) + 1
        return f"ADM-{year}-{seq[year]:05d}"

    def extra(cls_by_year: dict[str, tuple[str, str]], final_status: str, left_on: date, reason: str | None,
              entry_year: int, gender: str | None = None) -> Story:
        adm = adm_for(entry_year)
        prng = ctx.rng(f"extra:{adm}")          # this pupil's own draws: a re-run gives them again
        gender = gender or ("male" if prng.random() < 0.52 else "female")
        first, last = new_name(gender, prng)
        first_year = min(cls_by_year)
        birth_year = int(first_year[:4]) - CLASS_AGE[cls_by_year[first_year][0]]
        st = Story(id=None, adm=adm, first=first, last=last, gender=gender,
                   dob=birth_date(birth_year, prng.randint(1, 12), prng.randint(1, 28)), house_id=prng.choice(houses),
                   enr=None, roll_no=None, extra=True, cls=cls_by_year[max(cls_by_year)][0],
                   reason=reason, final_status=final_status)
        names = sorted(cls_by_year)
        for i, yn in enumerate(names):
            cname, letter = cls_by_year[yn]
            yr = ctx.year(yn)
            last_row = i == len(names) - 1
            st.rows.append({"year": yn, "class": cname, "letter": letter,
                            "status": final_status if last_row else "promoted",
                            "enrolled_on": yr.start, "left_on": left_on if last_row else ctx.years[ctx.years.index(yr) + 1].start})
        st.entry_year = entry_year
        st.orig = _admission_date(prng, entry_year)
        first_row = st.rows[0]
        if ctx.year(first_row["year"]).start < st.orig <= ctx.year(first_row["year"]).end:
            first_row["enrolled_on"] = st.orig
        stories.append(st)
        return st

    def entry_for(cname_first: str, first_year: str) -> int:
        """When a pupil first in the system in ``first_year`` originally joined."""
        y0 = int(first_year[:4])
        ci = CLASS_ORDER.index(cname_first)
        if first_year != "2024-25":
            return y0
        k = rng.choice([0, 0, 0, 3, 3, 8, 13] if ci >= 13 else [0, 0, 0, 3, 3, 8] if ci >= 8 else [0, 0, 3])
        k = min(k, ci)
        return y0 - (ci - k)

    # Cohorts the size of today's sections (demo_school.section_size).
    from demo import section_size
    for letter in ("A", "B"):
        batch = section_size("Class 12", letter)
        for _ in range(batch - rng.randint(0, 3)):  # passed out March 2026: Class 11 in 2024-25, Class 12 in 2025-26
            history = {"2024-25": ("Class 11", letter), "2025-26": ("Class 12", letter)}
            if rng.random() < 0.12:
                history.pop("2024-25")
            extra(history, "completed", date(2026, 3, 31), None, entry_for(history[min(history)][0], min(history)))
        for _ in range(batch - rng.randint(1, 4)):  # passed out March 2025
            history = {"2024-25": ("Class 12", letter)}
            extra(history, "completed", date(2025, 3, 31), None, entry_for("Class 12", "2024-25"))

    # Left after Class 10 for a PU college (end of 2024-25 and 2025-26).
    for yn, n in (("2024-25", 14), ("2025-26", 17)):
        for _ in range(n):
            letter = rng.choice(letters_of("Class 10", yn))
            history = {yn: ("Class 10", letter)}
            if yn == "2025-26" and rng.random() < 0.8:
                history["2024-25"] = ("Class 9", rng.choice(letters_of("Class 9", "2024-25")))
            y_end = ctx.year(yn).end
            extra(history, "transferred", y_end, "Joined PU college after Class 10",
                  entry_for(history[min(history)][0], min(history)))

    # Transfers at the end of a year, and in the middle of one.
    def transfer(yn: str, mid: bool):
        yr = ctx.year(yn)
        ci = rng.randint(3, 12)                       # Class 1 to Class 9
        cname = CLASS_ORDER[ci]
        history = {yn: (cname, rng.choice(letters_of(cname, yn)))}
        prev = yname.index(yn) - 1
        if prev >= 0 and rng.random() < 0.6:
            history[yname[prev]] = (CLASS_ORDER[ci - 1], rng.choice(letters_of(CLASS_ORDER[ci - 1], yname[prev])))
        if mid:
            left = yr.start + timedelta(days=rng.randint(95, 230))
            left = min(left, ctx.today - timedelta(days=20))
        else:
            left = yr.end
        reason = rng.choice([r for r in P.LEAVING_REASONS if "PU" not in r])
        extra(history, "transferred", left, reason, entry_for(history[min(history)][0], min(history)))

    for yn, end_of_year, mid in (("2024-25", 16, 7), ("2025-26", 18, 8), ("2026-27", 0, 9)):
        for _ in range(end_of_year):
            transfer(yn, False)
        for _ in range(mid):
            transfer(yn, True)
    # Withdrawals: a Nursery child who did not settle, and a Class 7 pupil with a long illness.
    w1 = extra({"2025-26": ("Nursery", "A")}, "withdrawn", date(2025, 7, 31), "Parents withdrew - child not ready for school", 2025)
    w2 = extra({"2024-25": ("Class 6", "B"), "2025-26": ("Class 7", "B")}, "withdrawn", date(2025, 11, 28),
               "Withdrawn on medical grounds", entry_for("Class 6", "2024-25"))
    _ = (w1, w2)

    _balance(ctx, stories)
    # ── 3. write students and enrollments ──────────────────────────────────────
    _write(ctx, stories, secs, rng)
    # ── 4. families ────────────────────────────────────────────────────────────
    _families(ctx, stories, rng)
    # ── 5. profiles (after families, so the parent names match the guardian rows) ─
    _profiles(ctx, stories, secs)
    _houses(ctx)


def _balance(ctx: Ctx, stories: list[Story]) -> None:
    """Spread each past class evenly over its sections, as the office allots them.

    Pupils mostly keep their letter from year to year, but a class that had more
    sections than the one it fed (Class 5 with A-C feeding a Class 6 with A-B)
    would otherwise leave a section nearly empty. Classes 11-12 keep their
    stream's section.
    """
    groups: dict[tuple, list[dict]] = {}
    for st in stories:
        for r in st.rows:
            if r["year"] != ctx.current.name:
                groups.setdefault((r["year"], r["class"]), []).append(r)
    for (year, cname), rows in groups.items():
        letters = letters_of(cname, year)
        if cname in ("Class 11", "Class 12"):
            continue
        sizes = {l: sum(1 for r in rows if r["letter"] == l) for l in letters}
        if max(sizes.values()) - min(sizes.values()) <= 2:
            continue
        order = sorted(rows, key=lambda r: (r["letter"], ctx.rng(f"bal:{year}:{id(r) and r['enrolled_on']}").random()))
        target = {l: len(rows) // len(letters) + (1 if i < len(rows) % len(letters) else 0)
                  for i, l in enumerate(letters)}
        # Keep whoever already fits; move the overflow to the emptiest sections.
        kept = {l: 0 for l in letters}
        overflow = []
        for r in order:
            if kept[r["letter"]] < target[r["letter"]]:
                kept[r["letter"]] += 1
            else:
                overflow.append(r)
        for r in overflow:
            l = min(letters, key=lambda x: (kept[x] - target[x], x))
            r["letter"] = l
            kept[l] += 1


def _admission_date(rng, entry_year: int) -> date:
    if rng.random() < 0.08:                                    # a mid-year joiner
        return date(entry_year, rng.choice([6, 7, 8]), rng.randint(1, 28))
    return date(entry_year, rng.choice([2, 3, 3, 3, 4]), rng.randint(1, 28))


def _place_current(ctx: Ctx, st: Story, ci: int, joined: int) -> None:
    """Past placements for a pupil on today's roster."""
    rng = ctx.rng(f"place:{st.adm}")
    st.final_status, st.reason = "active", None
    rows = []
    if joined <= 2024 and ci >= 2:
        cname = CLASS_ORDER[ci - 2]
        rows.append({"year": "2024-25", "class": cname, "letter": _past_letter(rng, cname, st.letter, "2024-25")})
    if joined <= 2025 and ci >= 1:
        cname = CLASS_ORDER[ci - 1]
        rows.append({"year": "2025-26", "class": cname, "letter": _past_letter(rng, cname, st.letter, "2025-26")})
    # Science/Commerce does not change between Class 11 and 12.
    for r in rows:
        if r["class"] == "Class 11" and st.cls == "Class 12":
            r["letter"] = st.letter
    for i, r in enumerate(rows):
        yr = ctx.year(r["year"])
        nxt = ctx.years[ctx.years.index(yr) + 1]
        r.update(status="promoted", enrolled_on=yr.start, left_on=nxt.start)
    st.rows = rows
    # When they first joined Green Valley.
    if joined >= 2025:
        st.entry_year = joined
    else:
        k = rng.choice([0, 0, 0, 0, 3, 3, 8]) if ci >= 8 else rng.choice([0, 0, 0, 3])
        st.entry_year = 2024 - (ci - 2 - min(k, ci - 2))
    st.orig = _admission_date(rng, st.entry_year)
    if st.orig.month >= 6 and st.entry_year >= 2024:
        # A mid-year joiner's first enrollment starts the day they joined.
        first = rows[0] if rows else None
        if first is not None and ctx.year(first["year"]).start <= st.orig:
            first["enrolled_on"] = st.orig
        elif first is None:
            st.current_enrolled_on = st.orig
    st.current_enrolled_on = getattr(st, "current_enrolled_on", ctx.year("2026-27").start)


def _past_letter(rng, cname: str, letter: str, session: str) -> str:
    options = letters_of(cname, session)
    return letter if letter in options else rng.choice(options)


def _write(ctx: Ctx, stories: list[Story], secs: dict, rng) -> None:
    cur = ctx.cur
    # Rolls: alphabetical per section and session, as Resequence rolls numbers them.
    by_sec: dict[tuple, list[Story]] = {}
    for st in stories:
        for r in st.rows:
            by_sec.setdefault((r["year"], r["class"], r["letter"]), []).append(st)
    roll: dict[tuple, str] = {}
    cur_name = ctx.current.name
    for key, pupils in by_sec.items():
        # This session's sections already hold the roster's rolls 1..n; a pupil who
        # joined and left during it takes the next number after them.
        start = 1
        if key[0] == cur_name:
            sec = secs[cur_name][(key[1], key[2])]
            start = 1 + int(ctx.one("""SELECT coalesce(max(roll_no::int), 0) FROM student_enrollments
                                        WHERE section_id=%s AND academic_year_id=%s AND roll_no ~ '^[0-9]+$'
                                          AND admission_no !~ '^ADM-20'""", (sec["id"], ctx.current.id)))
        ordered = sorted(pupils, key=lambda s: (s.first.lower(), s.last.lower(), s.adm))
        for i, st in enumerate(ordered, start=start):
            roll[(st.adm, key[0])] = str(i)
    past_ids = [y.id for y in ctx.years if not y.is_current]
    # Clear past rolls first so a re-run that reorders them never trips uq_enrollment_roll.
    cur.execute("""UPDATE student_enrollments SET roll_no=NULL
                    WHERE school_id=%s AND (academic_year_id = ANY(%s) OR admission_no ~ '^ADM-20[0-9]{2}-[0-9]{5}$')""",
                (ctx.school, past_ids))

    for st in stories:
        created = ctx.at(max(st.orig, GO_LIVE), 11, 30)
        if st.extra:
            last = st.rows[-1]
            sec = secs[last["year"]][(last["class"], last["letter"])]
            yr = ctx.year(last["year"])
            status = {"completed": "graduated", "transferred": "transferred", "withdrawn": "inactive"}[st.final_status]
            st.id = ctx.one("""
                INSERT INTO students (school_id, admission_no, first_name, last_name, gender, date_of_birth,
                                      roll_no, section_id, academic_year_id, status, orig_admission_date, created_at)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON CONFLICT (school_id, admission_no) DO UPDATE
                  SET section_id=EXCLUDED.section_id, academic_year_id=EXCLUDED.academic_year_id,
                      roll_no=EXCLUDED.roll_no, status=EXCLUDED.status,
                      orig_admission_date=EXCLUDED.orig_admission_date, created_at=EXCLUDED.created_at,
                      date_of_birth=EXCLUDED.date_of_birth
                RETURNING id""",
                (ctx.school, st.adm, st.first, st.last, st.gender, st.dob, roll[(st.adm, last["year"])],
                 sec["id"], yr.id, status, st.orig, created))
            ctx.count("students (former)")
        else:
            cur.execute("UPDATE students SET orig_admission_date=%s, created_at=%s WHERE id=%s",
                        (st.orig, created, st.id))
        prev_enr = None
        for r in st.rows:
            yr = ctx.year(r["year"])
            sec = secs[r["year"]][(r["class"], r["letter"])]
            if r["left_on"] and r["left_on"] < r["enrolled_on"]:
                r["left_on"] = min(r["enrolled_on"] + timedelta(days=75), ctx.today - timedelta(days=10), yr.end)
            enr_created = ctx.at(r["enrolled_on"] if r["enrolled_on"] >= GO_LIVE else GO_LIVE, 9, 15)
            prev_enr = ctx.one("""
                INSERT INTO student_enrollments (school_id, student_id, academic_year_id, class_id, stream_id,
                    section_id, roll_no, admission_no, enrolled_on, left_on, status, house_id, is_current,
                    promoted_from_id, notes, created_by, created_at)
                VALUES (%s,%s,%s,%s,(SELECT stream_id FROM sections WHERE id=%s),%s,%s,%s,%s,%s,%s,%s,false,%s,%s,%s,%s)
                ON CONFLICT (school_id, student_id, academic_year_id) DO UPDATE
                  SET class_id=EXCLUDED.class_id, stream_id=EXCLUDED.stream_id, section_id=EXCLUDED.section_id,
                      roll_no=EXCLUDED.roll_no, enrolled_on=EXCLUDED.enrolled_on, left_on=EXCLUDED.left_on,
                      status=EXCLUDED.status, house_id=EXCLUDED.house_id, is_current=false,
                      promoted_from_id=EXCLUDED.promoted_from_id, notes=EXCLUDED.notes,
                      created_at=EXCLUDED.created_at
                RETURNING id""",
                (ctx.school, st.id, yr.id, sec["class_id"], sec["id"], sec["id"], roll[(st.adm, r["year"])], st.adm,
                 r["enrolled_on"], r["left_on"] if r["status"] != "active" else None, r["status"], st.house_id,
                 prev_enr, st.reason if r is st.rows[-1] and st.extra else None, ctx.principal, enr_created))
            ctx.count("enrollments (past or closed)")
        if not st.extra:
            # The current row stays demo_school's; we add where it came from and when it began.
            cur.execute("""UPDATE student_enrollments SET promoted_from_id=%s, enrolled_on=%s, created_at=%s,
                                  stream_id=(SELECT stream_id FROM sections WHERE id=section_id)
                            WHERE id=%s""",
                        (prev_enr, st.current_enrolled_on,
                         ctx.at(st.current_enrolled_on if prev_enr is None else ctx.current.start, 9, 15), st.enr))


def _families(ctx: Ctx, stories: list[Story], rng) -> None:
    """Two parents per family; brothers and sisters share them."""
    cur = ctx.cur
    current = [s for s in stories if not s.extra]
    by_key = {(s.cls, s.letter, int(s.roll_no or 0)): s for s in current}
    # The demo parent's two children are brother and sister in this story.
    pairs: list[tuple[Story, Story]] = []
    demo_kids = [by_key.get(k) for k in PARENT_CHILDREN]
    if all(demo_kids):
        pairs.append((demo_kids[0], demo_kids[1]))
    taken = {s.adm for p in pairs for s in p}
    login_kids = {by_key[(c, l, r)].adm for c, l, r in STUDENT_LOGINS.values() if (c, l, r) in by_key}
    pool = [s for s in current if s.adm not in taken and s.adm not in login_kids]
    srng = ctx.rng("siblings")
    srng.shuffle(pool)
    older = [s for s in pool if CLASS_ORDER.index(s.cls) >= 6]
    younger = [s for s in pool if CLASS_ORDER.index(s.cls) <= 9]
    # Brothers and sisters already share a surname on the roll: pair them, two or
    # more classes apart, rather than renaming anyone.
    by_surname: dict[str, list[Story]] = {}
    for y in younger:
        by_surname.setdefault(y.last, []).append(y)
    for o in older:
        if len(pairs) >= 120:
            break
        if o.adm in taken:
            continue
        y = next((y for y in by_surname.get(o.last, []) if y.adm not in taken
                  and CLASS_ORDER.index(o.cls) - CLASS_ORDER.index(y.cls) >= 2), None)
        if y:
            pairs.append((o, y))
            taken |= {o.adm, y.adm}
    # A few former pupils have a brother or sister still here.
    former = [s for s in stories if s.extra and s.final_status == "completed"]
    for f in former:
        if sum(1 for o, _ in pairs if o.extra) >= 20:
            break
        y = next((y for y in by_surname.get(f.last, []) if y.adm not in taken), None)
        if y:
            pairs.append((f, y))
            taken |= {f.adm, y.adm}

    family_of: dict[str, Story] = {y.adm: o for o, y in pairs}   # pupil -> eldest sibling (whose guardians are used)
    # The demo parent login is the father in the demo children's family.
    parent_gid = ctx.one("SELECT id FROM guardians WHERE school_id=%s AND user_id IS NOT NULL AND email=%s",
                         (ctx.school, "parent@demo.skolarbot.com"))
    demo_head = demo_kids[0].adm if all(demo_kids) else None

    guardians: dict[tuple[str, str], object] = {}
    for st in stories:
        head = family_of.get(st.adm, st)
        frng = ctx.rng(f"family:{head.adm}")
        mother_primary = frng.random() < 0.15
        for relation in ("father", "mother"):
            key = (head.adm, relation)
            if key not in guardians and relation == "father" and head.adm == demo_head and parent_gid:
                guardians[key] = parent_gid
            if key not in guardians:
                first = frng.choice(P.MEN if relation == "father" else P.WOMEN)
                occupation = frng.choice(P.OCCUPATIONS_M if relation == "father" else P.OCCUPATIONS_F)
                qual = frng.choice(P.QUALIFICATIONS)
                email = f"{relation}.{head.adm.lower()}@example.com"
                created = ctx.at(max(head.orig, GO_LIVE), 11, 35)
                gid = ctx.upsert_by("guardians", {"school_id": ctx.school, "email": email}, {
                    "first_name": first, "last_name": head.last, "relation": relation,
                    "phone": P.mobile(frng),
                    "extra": {"occupation": occupation, "qualification": qual,
                              "annualIncome": frng.choice(["3-6 lakh", "6-12 lakh", "12-25 lakh", "25 lakh+"])},
                    "created_at": created})
                guardians[key] = gid
            gid = guardians[key]
            primary = (relation == "mother") == mother_primary
            cur.execute("""
                INSERT INTO student_guardians (school_id, student_id, guardian_id, is_primary, created_at)
                VALUES (%s,%s,%s,%s,%s)
                ON CONFLICT (student_id, guardian_id) DO UPDATE SET is_primary=EXCLUDED.is_primary""",
                (ctx.school, st.id, gid, primary, ctx.at(max(st.orig, GO_LIVE), 11, 40)))
        st.guardian_ids = {rel: guardians[(head.adm, rel)] for rel in ("father", "mother")}
        # Seed guardians this pupil no longer has (a younger sibling's own, from an
        # earlier run) let go of them.
        if True:
            cur.execute("""DELETE FROM student_guardians sg USING guardians g
                            WHERE sg.guardian_id=g.id AND sg.student_id=%s AND g.id <> ALL(%s)
                              AND g.email ~ '^(father|mother)\\.adm-.*@example\\.com$'""",
                        (st.id, list(st.guardian_ids.values())))
    # Seed-owned guardians nobody links to any more.
    cur.execute("""DELETE FROM guardians g WHERE g.school_id=%s AND g.email ~ '^(father|mother)\\.adm-.*@example\\.com$'
                     AND g.user_id IS NULL
                     AND NOT EXISTS (SELECT 1 FROM student_guardians sg WHERE sg.guardian_id=g.id)
                     AND NOT EXISTS (SELECT 1 FROM ptm_meetings p WHERE p.guardian_id=g.id)""", (ctx.school,))
    # The demo parent login stays its children's primary guardian (demo_school.link_logins).
    if parent_gid:
        for kid in demo_kids:
            if kid:
                cur.execute("UPDATE student_guardians SET is_primary=(guardian_id=%s) WHERE student_id=%s",
                            (parent_gid, kid.id))
    ctx.count("sibling families", len(pairs))


def _profiles(ctx: Ctx, stories: list[Story], secs: dict) -> None:
    cur = ctx.cur
    g = {r["id"]: r for r in ctx.dicts("SELECT id, first_name, last_name, phone, email, extra FROM guardians WHERE school_id=%s",
                                         (ctx.school,))}
    for st in stories:
        rng = ctx.rng(f"profile:{st.adm}")
        fam = getattr(st, "guardian_ids", {})
        f, m = g.get(fam.get("father")), g.get(fam.get("mother"))
        addr, pin = P.address(ctx.rng(f"address:{fam.get('father')}"))   # siblings share a home
        age = (ctx.today - st.dob).days / 365.25
        height = round(55 + 6.2 * min(age, 17) + rng.uniform(-6, 6))
        weight = round(max(12, 2.4 * min(age, 17) + 6 + rng.uniform(-4, 6)))
        last = st.rows[-1] if st.rows else None
        cname = st.cls if not st.extra else (last["class"] if last else st.cls)
        session = ctx.current.name if not st.extra else last["year"]
        father = f"{f['first_name']} {f['last_name'] or ''}".strip() if f else ""
        mother = f"{m['first_name']} {m['last_name'] or ''}".strip() if m else ""
        aad = P.aadhaar(rng)
        prof = {
            "dob": st.dob.isoformat(), "gender": st.gender.capitalize(), "bloodGroup": rng.choice(P.BLOOD),
            "religion": rng.choice(P.RELIGIONS), "category": rng.choice(P.CATEGORIES), "nationality": "Indian",
            "aadhar": aad, "aadhaar": aad, "fatherAadhar": P.aadhaar(rng), "motherAadhar": P.aadhaar(rng),
            "height": f"{height} cm", "weight": f"{weight} kg",
            "pen": f"2{rng.randint(10**9, 10**10 - 1)}",
            "admissionNo": st.adm, "admissionDate": st.orig.isoformat(), "joiningDate": st.orig.isoformat(),
            "admissionType": "New", "session": session, "className": cname,
            "regNo": f"REG-{st.orig.year}-{rng.randint(10000, 99999)}",
            "fatherName": father, "motherName": mother, "parent": father,
            "fatherOccupation": (f or {}).get("extra", {}).get("occupation", ""),
            "motherOccupation": (m or {}).get("extra", {}).get("occupation", ""),
            "fatherQualification": (f or {}).get("extra", {}).get("qualification", ""),
            "motherQualification": (m or {}).get("extra", {}).get("qualification", ""),
            "fatherContact": (f or {}).get("phone", ""), "motherContact": (m or {}).get("phone", ""),
            "phone": (f or {}).get("phone", ""), "contact": (f or {}).get("phone", ""),
            "parentEmail": (f or {}).get("email", ""), "email": (f or {}).get("email", ""),
            "address": addr, "currentAddress": addr, "permanentAddress": addr,
            "city": "Bengaluru", "state": "Karnataka", "pincode": pin, "enabled": True,
        }
        if CLASS_ORDER.index(cname) >= 6:
            prof["apaar"] = str(rng.randint(10**11, 10**12 - 1))
        if st.entry_year >= 2018 and CLASS_ORDER.index(cname) > 3 and rng.random() < 0.7:
            prof["previousSchool"] = rng.choice(P.PREVIOUS_SCHOOLS)
            prof["admissionType"] = "Transfer"
        if st.extra and st.reason:
            prof["remarks"] = st.reason
        cur.execute("UPDATE students SET profile = profile || %s WHERE id=%s", (Jsonb(prof), st.id))
    ctx.count("student profiles", len(stories))


def _houses(ctx: Ctx) -> None:
    """House strengths from the current, active enrollments (house_members.py's rule)."""
    for (hid,) in ctx.all("SELECT id FROM houses WHERE school_id=%s", (ctx.school,)):
        n, male, junior, middle, senior = ctx.cur.execute("""
            SELECT count(*), count(*) FILTER (WHERE s.gender='male'),
                   count(*) FILTER (WHERE c.level <= 5), count(*) FILTER (WHERE c.level BETWEEN 6 AND 8),
                   count(*) FILTER (WHERE c.level >= 9)
              FROM student_enrollments e JOIN students s ON s.id=e.student_id JOIN classes c ON c.id=e.class_id
             WHERE e.school_id=%s AND e.is_current AND e.status='active' AND e.house_id=%s""",
            (ctx.school, hid)).fetchone()
        ctx.cur.execute("UPDATE houses SET members=%s, male=%s, female=%s, junior=%s, middle=%s, senior=%s WHERE id=%s",
                        (n, male, n - male, junior, middle, senior, hid))
