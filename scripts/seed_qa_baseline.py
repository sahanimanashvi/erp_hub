#!/usr/bin/env python
"""Make QA Test School's baseline for manual testing, and QA Setup School for the School Setup cases.

Before this, every case outside the Super Admin and public-site sheets waited for
SET-001 to SET-016, one tester's School Setup cases, and was recorded Blocked until
they passed. This makes the same baseline through the ERP's own endpoints (the ones
the School Setup wizard, Add Employee, Students and Parents screens call), so the data
has the shape the app gives it, and saves every login in the QA tracker's test data:

  * QA Test School (found by the tracker's ``school.slug``): its profile; session 2026-2027 marked
    current; Class 5 and Class 6 with sections A and B; the six common subjects in
    both; department Academics; T1, T2 (teachers) and ACC (accountant) with logins;
    T1 class teacher of 5-A, Mathematics 5 and 6 to T1, English 5 to T2; S1, S2 in
    5-A and S3 in 6-A with Student Portal logins; P1, father of S1 and S3, with one
    Parent Portal login for both. The principal's password is reset so the tracker
    holds it (the reset is emailed to the principal's own address).
  * QA Setup School: an empty school with its own principal, where the School Setup
    sheet and SA-010/SA-011 run, so they can rename, suspend and refill it.
  * Last, ``school.seeded`` in the tracker: from then on no other sheet waits for the
    School Setup cases.

Re-running is safe: anything already there is found and kept, and a login the tracker
already holds a password for is left alone.

Staff and the principals get addresses in the tester's mailbox (``--mailbox``, default
the one the principal's saved login uses: ``x+qapr@gmail.com`` gives ``x+qat1@gmail.com``).
Staff and principal logins email their credentials there, as for a real school; student
and parent logins never email.

    ERP_SMS/.venv/bin/python ERP_SMS/scripts/seed_qa_baseline.py --dry-run   # look only
    ERP_SMS/.venv/bin/python ERP_SMS/scripts/seed_qa_baseline.py

Needs the ERP backend (SKOLAR_API, default http://localhost:8000), the super admin's
email and password (asked for; never stored), and a QA tracker token (QA_TRACKER_TOKEN:
the tracker's Account page > Claude Code access, as a supervisor; QA_TRACKER_URL,
default http://localhost:3004/api/mcp).
"""

from __future__ import annotations

import argparse
import datetime as dt
import getpass
import json
import os
import re
import secrets
import sys
from typing import Any

import httpx

API = os.environ.get("SKOLAR_API", "http://localhost:8000").rstrip("/")
TRACKER = os.environ.get("QA_TRACKER_URL", "http://localhost:3004/api/mcp")

# SET-003, less the logo (a file to pick, and optional for the checklist).
PROFILE = {"board": "CBSE", "regNo": "QA-REG-01", "principalName": "QA Principal", "address": "QA Street 1, Sector 5",
           "city": "Pune", "state": "Maharashtra", "country": "India", "phone": "9000000001", "website": "https://example.com"}
SESSION = {"name": "2026-2027", "start_date": "2026-04-01", "end_date": "2027-03-31"}
CLASSES = [("Class 5", 5, "Primary"), ("Class 6", 6, "Middle")]
SECTIONS = ["A", "B"]
# The wizard's "+ Common subjects" (SubjectsStage.tsx COMMON).
SUBJECTS = [("English", "ENG"), ("Hindi", "HIN"), ("Mathematics", "MATH"), ("Science", "SCI"), ("Social Science", "SST"), ("Computer", "COMP")]
DEPARTMENT = "Academics"
# code, employee no, first, last, membership role, designation, phone (SET-007).
STAFF = [
    ("T1", "QA-T1", "QA Teacher", "One", "teacher", "Teacher", "9000000011"),
    ("T2", "QA-T2", "QA Teacher", "Two", "teacher", "Teacher", "9000000012"),
    ("ACC", "QA-ACC", "QA", "Accountant", "accountant", "Accountant", "9000000013"),
]
# (class, section, subject code, staff code) (SET-008).
TEACHING = [("Class 5", "A", "MATH", "T1"), ("Class 5", "B", "MATH", "T1"), ("Class 5", "A", "ENG", "T2"),
            ("Class 5", "B", "ENG", "T2"), ("Class 6", "A", "MATH", "T1"), ("Class 6", "B", "MATH", "T1")]
# code, first, last, gender, date of birth, class, section, roll (SET-009).
STUDENTS = [
    ("S1", "QA Student", "One", "male", "2015-06-10", "Class 5", "A", "1"),
    ("S2", "QA Student", "Two", "female", "2015-08-12", "Class 5", "A", "2"),
    ("S3", "QA Student", "Three", "male", "2014-05-05", "Class 6", "A", "1"),
]
PARENT = {"first_name": "QA Parent", "last_name": "One", "relation": "father", "phone": "9000000021"}
SETUP_SCHOOL = "QA Setup School"


class Failed(Exception):
    pass


def password() -> str:
    """Readable, like the app's own temporary passwords: Word@1234."""
    word = secrets.choice(["Cedar", "Maple", "Harbor", "Summit", "Willow", "Falcon", "Meadow", "Quartz"])
    return f"{word}@{secrets.randbelow(9000) + 1000}"


class Api:
    def __init__(self, http: httpx.Client, token: str) -> None:
        self.http, self.token = http, token

    def call(self, method: str, path: str, body: Any = None, ok: tuple[int, ...] = (200, 201)) -> Any:
        r = self.http.request(method, API + path, json=body, headers={"authorization": f"Bearer {self.token}"})
        data = r.json() if r.content else None
        if r.status_code not in ok:
            err = data.get("error") if isinstance(data, dict) else None
            msg = err.get("message") if isinstance(err, dict) else (data.get("detail") if isinstance(data, dict) else data)
            raise Failed(f"{method} {path.split('?')[0]} -> {r.status_code}: {str(msg)[:300]}")
        return data

    def items(self, path: str) -> list[dict]:
        sep = "&" if "?" in path else "?"
        out: list[dict] = []
        while True:
            page = self.call("GET", f"{path}{sep}limit=100&offset={len(out)}")
            out += page["items"]
            if not page["meta"]["has_next"]:
                return out


class Tracker:
    """The QA tracker's MCP endpoint: get_test_data and save_test_data."""

    def __init__(self, http: httpx.Client, token: str) -> None:
        self.http, self.token, self.n = http, token, 0

    def tool(self, name: str, args: dict) -> Any:
        self.n += 1
        r = self.http.post(
            TRACKER,
            json={"jsonrpc": "2.0", "id": self.n, "method": "tools/call", "params": {"name": name, "arguments": args}},
            headers={"authorization": f"Bearer {self.token}", "accept": "application/json, text/event-stream"},
        )
        if r.status_code != 200:
            raise Failed(f"tracker {name} -> {r.status_code}: {r.text[:200]}")
        res = r.json()["result"]
        text = res["content"][0]["text"]
        if res.get("isError"):
            raise Failed(f"tracker {name}: {text}")
        return json.loads(text)

    def values(self) -> dict[str, dict]:
        data = self.tool("get_test_data", {})
        rows = data if isinstance(data, list) else data.get("values", [])
        return {v["key"]: v for v in rows}

    def save(self, values: dict[str, str], case_id: str | None = None) -> None:
        args: dict[str, Any] = {"values": [{"key": k, "value": v} for k, v in values.items()]}
        if case_id:
            args["caseId"] = case_id
        self.tool("save_test_data", args)


def sign_in_superadmin(http: httpx.Client) -> str:
    email = os.environ.get("SA_EMAIL") or input("Super admin email: ").strip()
    pw = os.environ.get("SA_PASSWORD") or getpass.getpass("Super admin password: ")
    r = http.post(API + "/api/auth/login", json={"email": email, "password": pw})
    if r.status_code != 200:
        raise Failed(f"super admin sign-in -> {r.status_code}")
    return r.json()["access_token"]


def in_school(http: httpx.Client, identity: str, school_id: str) -> Api:
    """The super admin's token scoped to one school: it passes every principal check there."""
    r = http.post(API + "/api/tenancy/context/switch", json={"school_id": school_id}, headers={"authorization": f"Bearer {identity}"})
    if r.status_code != 200:
        raise Failed(f"switch to school {school_id} -> {r.status_code}: {r.text[:200]}")
    return Api(http, r.json()["access_token"])


def mailbox_for(pr_login: str, override: str | None) -> tuple[str, str]:
    """("name", "gmail.com") from "name+qapr@gmail.com", so T1 is name+qat1@gmail.com."""
    m = re.fullmatch(r"([^+@]+)(?:\+[^@]*)?@(.+)", override or pr_login)
    if not m:
        raise Failed(f"cannot make addresses from {override or pr_login!r}: pass --mailbox you@example.com")
    return m.group(1), m.group(2)


def seed_school(api: Api, school: dict, saved: dict[str, dict], box: tuple[str, str], tag: str, dry: bool) -> tuple[dict[str, str], list[str]]:
    """The baseline in the school `api` is scoped to. Returns the test data to save and what was done."""
    out: dict[str, str] = {}
    done: list[str] = []
    addr = lambda code: f"{box[0]}+qa{code.lower()}@{box[1]}"  # noqa: E731

    def make(what: str, fn):  # noqa: ANN001, ANN202
        """Do one write, or in a dry run only say it would."""
        done.append(("would " if dry else "") + what)
        return None if dry else fn()

    # 0. Profile (ProfileStage): the `general` settings document, merged, and the school's own record.
    general = api.call("GET", "/api/erp/settings/general").get("value") or {}
    if not str(general.get("address") or "").strip():
        profile = {**PROFILE, "schoolName": school["name"], "email": addr("office")}
        make("fill in the school profile", lambda: api.call("PUT", "/api/erp/settings/general", {"value": {**general, **profile}}))
        make("put the address and phone on the school", lambda: api.call("PATCH", f"/api/tenancy/schools/{school['id']}", {
            "phone": PROFILE["phone"], "city": PROFILE["city"], "address": PROFILE["address"]}))

    # 1. Session (SessionStage).
    years = api.items("/api/erp/academic-years")
    year = next((y for y in years if y["name"].replace(" ", "") == SESSION["name"]), None)
    if year is None:
        year = make(f"create session {SESSION['name']}", lambda: api.call("POST", "/api/erp/academic-years", {**SESSION, "is_current": True}))
    elif not year.get("is_current"):
        year = make(f"mark session {SESSION['name']} current", lambda: api.call("PATCH", f"/api/erp/academic-years/{year['id']}", {"is_current": True}))
    year_id = year["id"] if year else None

    # 2. Classes and sections (ClassesStage).
    classes = {c["name"]: c for c in (api.items(f"/api/erp/classes?academic_year_id={year_id}") if year_id else [])}
    sections: dict[tuple[str, str], str | None] = {}
    for name, level, dept in CLASSES:
        c = classes.get(name) or make(f"create {name}", lambda: api.call(
            "POST", "/api/erp/classes", {"name": name, "level": level, "department": dept, "class_type": "Yearly", "academic_year_id": year_id}))
        classes[name] = c
        have = {s["name"]: s for s in api.items(f"/api/erp/sections?class_id={c['id']}")} if c else {}
        for sec in SECTIONS:
            s = have.get(sec) or make(f"create section {name}-{sec}", lambda: api.call(
                "POST", "/api/erp/sections", {"class_id": c["id"], "name": sec, "capacity": 40}))
            sections[(name, sec)] = s["id"] if s else None

    # 3. Subjects, once per class (SubjectsStage).
    subjects: dict[tuple[str, str], str | None] = {}
    for name, _, _ in CLASSES:
        c = classes.get(name)
        have = {s["code"]: s for s in api.items(f"/api/erp/subjects?class_id={c['id']}")} if c else {}
        for sub, code in SUBJECTS:
            s = have.get(code) or make(f"add {sub} to {name}", lambda: api.call(
                "POST", "/api/erp/subjects", {"name": sub, "code": code, "academic_year_id": year_id, "class_id": c["id"], "is_elective": False}))
            subjects[(name, code)] = s["id"] if s else None

    # 4. Department and staff with logins (Employee > Department, Add Employee).
    if not any(d.get("data", {}).get("name") == DEPARTMENT for d in api.call("GET", "/api/erp/records/departments")):
        make(f"create department {DEPARTMENT}", lambda: api.call("POST", "/api/erp/records/departments", {"data": {"name": DEPARTMENT, "enabled": "Enabled"}}))
    staff_ids: dict[str, str | None] = {}
    for code, emp, first, last, role, designation, phone in STAFF:
        email = addr(code)
        found = next((s for s in api.items(f"/api/erp/staff?q={emp}") if s["employee_no"] == emp), None)
        if found:
            staff_ids[code] = found["id"]
            if f"{code}.password" not in saved:
                pw = password()
                make(f"set a new password for {code}", lambda: api.call(
                    "POST", "/api/tenancy/schools/me/members/password", {"email": found.get("email") or email, "password": pw, "role": role}))
                out[f"{code}.password"] = pw
            out[f"{code}.login"] = found.get("email") or email
            continue
        pw = password()
        login = make(f"create {code}'s login {email}", lambda: api.call(
            "POST", "/api/tenancy/schools/me/members", {"email": email, "full_name": f"{first} {last}", "role": role, "password": pw}))
        s = make(f"add {code} ({first} {last}) as staff", lambda: api.call("POST", "/api/erp/staff", {
            "employee_no": emp, "first_name": first, "last_name": last, "email": email, "phone": phone, "designation": designation,
            "user_id": login["user_id"], "profile": {"department": DEPARTMENT, "loginEmail": email, "username": email}}))
        staff_ids[code] = s["id"] if s else None
        out.update({f"{code}.login": email, f"{code}.password": pw})

    # 5. T1 class teacher of 5-A; subject teachers (AssignStage).
    sec_5a = sections[("Class 5", "A")]
    current = next((s for s in api.items(f"/api/erp/sections?class_id={classes['Class 5']['id']}") if s["name"] == "A"), None) if classes.get("Class 5") else None
    if not current or current.get("class_teacher_id") != staff_ids.get("T1"):
        make("make T1 class teacher of 5-A", lambda: api.call("PATCH", f"/api/erp/sections/{sec_5a}", {"class_teacher_id": staff_ids["T1"]}))
    for cls, sec, code, who in TEACHING:
        make(f"set {who} to teach {code} in {cls}-{sec}", lambda: api.call("PUT", "/api/erp/teaching-assignments/cell", {
            "section_id": sections[(cls, sec)], "subject_id": subjects[(cls, code)], "staff_id": staff_ids[who]}))

    # 6. Students with Student Portal logins (Students > Add, Create login).
    # Sent as an import: a seed has no Aadhaar numbers, and the school's
    # "Require Aadhaar at admission" (on by default) is for the admission forms.
    student_ids: dict[str, str | None] = {}
    for code, first, last, gender, dob, cls, sec, roll in STUDENTS:
        adm = f"QA{tag}-{code}"
        found = next((s for s in api.items(f"/api/erp/students?q={first}") if s["first_name"] == first and s.get("last_name") == last), None)
        s = found or make(f"admit {code} ({first} {last}) to {cls}-{sec}", lambda: api.call("POST", "/api/erp/students?source=import", {
            "admission_no": adm, "first_name": first, "last_name": last, "gender": gender, "date_of_birth": dob,
            "roll_no": roll, "section_id": sections[(cls, sec)], "academic_year_id": year_id}))
        student_ids[code] = s["id"] if s else None
        if s:
            out[f"{code}.admissionNo"] = s["admission_no"]
        if not found or f"{code}.password" not in saved:
            pw = password()
            login = make(f"create {code}'s Student Portal login", lambda: api.call("POST", "/api/erp/student-logins", {"student_id": s["id"], "password": pw}))
            if login and login.get("existed"):
                # An existing login keeps its password: set ours.
                api.call("POST", f"/api/erp/student-logins/{s['id']}/reset-password", {"password": pw})
            if login:
                out.update({f"{code}.login": login["username"], f"{code}.password": pw})

    # 7. P1: father of S1 with a Parent Portal login, then of S3 on the same login (Parents).
    if student_ids.get("S1"):
        g1 = api.call("GET", f"/api/erp/students/{student_ids['S1']}/guardians")
        p1 = next((g for g in g1 if g["first_name"] == PARENT["first_name"]), None)
        email = addr("P1")
        p1 = p1 or make("add P1 as father of S1", lambda: api.call(
            "POST", f"/api/erp/students/{student_ids['S1']}/guardians", {**PARENT, "email": email, "is_primary": True}))
        if p1 and not p1.get("user_id"):
            login = make("create P1's Parent Portal login", lambda: api.call("POST", "/api/erp/parent-logins", {"student_id": student_ids["S1"], "email": email}))
            if login:
                out.update({"P1.login": login["username"], "P1.password": login["password"]})
                p1 = next(g for g in api.call("GET", f"/api/erp/students/{student_ids['S1']}/guardians") if g["first_name"] == PARENT["first_name"])
        elif p1 and "P1.password" not in saved:
            login = make("set a new password for P1", lambda: api.call("POST", f"/api/erp/parent-logins/{p1['id']}/reset-password", {}))
            if login:
                out.update({"P1.login": login.get("username") or p1.get("email") or email, "P1.password": login["password"]})
    else:
        p1 = None
        done.append("would add P1 as father of S1 and S3, with one Parent Portal login")
    if p1 and p1.get("user_id") and student_ids.get("S3"):
        g3 = api.call("GET", f"/api/erp/students/{student_ids['S3']}/guardians")
        if not any(g.get("user_id") == p1["user_id"] for g in g3):
            make("add P1 as father of S3, on the same login", lambda: api.call("POST", f"/api/erp/students/{student_ids['S3']}/guardians", {
                **PARENT, "email": p1.get("email") or addr("P1"), "user_id": p1["user_id"], "is_primary": True}))
    return out, done


def find_school(sa: Api, slug: str) -> dict | None:
    return next((s for s in sa.items("/api/tenancy/schools") if s["slug"] == slug), None)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="sign in and look, change nothing")
    ap.add_argument("--mailbox", help="the tester mailbox to make addresses in, e.g. you@gmail.com")
    args = ap.parse_args()
    token = os.environ.get("QA_TRACKER_TOKEN")
    if not token:
        print("QA_TRACKER_TOKEN is required (the tracker's Account page > Claude Code access).", file=sys.stderr)
        return 2
    tag = dt.date.today().strftime("%y%m%d")
    with httpx.Client(timeout=60) as http:
        tracker = Tracker(http, token)
        saved = tracker.values()
        slug, pr_login = saved.get("school.slug", {}).get("value"), saved.get("PR.login", {}).get("value")
        if not slug or not pr_login:
            print("The tracker has no school.slug or PR.login: run SA-004 (create QA Test School) first.", file=sys.stderr)
            return 1
        box = mailbox_for(pr_login, args.mailbox)
        identity = sign_in_superadmin(http)
        sa = Api(http, identity)

        # QA Test School: the principal's password into the tracker, then the baseline.
        school = find_school(sa, slug)
        if not school:
            raise Failed(f"no school with slug {slug}")
        if school["status"] not in ("active", "trial"):
            raise Failed(
                f"QA Test School ({slug}) is {school['status']}: nobody can sign in to it. Set it Active again "
                "(Super Admin > Schools / Tenants > the school > Subscription > Status), then run this again."
            )
        print(f"QA Test School: {school['name']} ({slug})")
        out: dict[str, str] = {}
        if "PR.password" not in saved:
            pw = password()
            print(f"  {'would reset' if args.dry_run else 'reset'} the principal's password ({pr_login}); it is emailed there")
            if not args.dry_run:
                sa.call("POST", "/api/tenancy/schools/admins/reset-password", {"email": pr_login, "password": pw, "school_name": school["name"]})
                tracker.save({"PR.password": pw}, "SA-004")
        values, done = seed_school(in_school(http, identity, school["id"]), school, saved, box, tag, args.dry_run)
        print("\n".join(f"  {d}" for d in done) or "  the baseline is already there")
        out.update(values)

        # QA Setup School: empty, with its own principal.
        setup_slug = saved.get("setup.school.slug", {}).get("value") or f"qa-setup-school-{dt.date.today():%Y%m%d}"
        setup = find_school(sa, setup_slug)
        setup_login = f"{box[0]}+qasetuppr@{box[1]}"
        if setup:
            print(f"{SETUP_SCHOOL}: already there ({setup_slug})")
        else:
            print(f"{SETUP_SCHOOL}: {'would provision' if args.dry_run else 'provisioning'} {setup_slug}, principal {setup_login}")
            if not args.dry_run:
                pw = password()
                sa.call("POST", "/api/tenancy/schools/provision", {
                    "school": {"name": SETUP_SCHOOL, "slug": setup_slug, "plan": school.get("plan") or "basic", "status": "active", "city": "Pune"},
                    "admin": {"email": setup_login, "password": pw, "full_name": "QA Setup Principal", "role": "principal"},
                })
                out["setup.PR.password"] = pw
            out.update({"setup.school.name": SETUP_SCHOOL, "setup.school.slug": setup_slug, "setup.PR.login": setup_login})

        if args.dry_run:
            print("\nDry run: nothing was changed or saved.")
            return 0
        tracker.save(out)
        tracker.save({"school.seeded": dt.date.today().isoformat()})
        print(f"\nSaved {len(out)} values in the tracker's test data, and school.seeded: no sheet waits for the School Setup cases now.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Failed as e:
        print(f"Stopped: {e}", file=sys.stderr)
        sys.exit(1)
