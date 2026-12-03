"""The staff story both HR steps read: who joined when, who left, who was promoted,
and what each grade is paid.

The current 78 (demo_school.py) plus the principal are today's staff. Most have
been here for years; a few joined while the school was on Skolar, each replacing
someone who left (``FORMER``) or filling a new post. Kept in one place so the
staff step (s10_staff) and the payroll step (s55_payroll) can never disagree on
whether somebody was employed in a given month.
"""
from __future__ import annotations

from datetime import date

import target
from ctx import Ctx

GO_LIVE = date(2024, 3, 22)
PAYROLL_FROM = date(2024, 4, 1)

PRINCIPAL = {"employee_no": "EMP-000", "first_name": "Sunanda", "last_name": "Rao", "gender": "female",
             "designation": "Principal", "email": "principal@greenvalley.edu", "joining": date(2016, 4, 1),
             "dob": date(1971, 8, 14), "qualification": "M.Sc., M.Ed., Ph.D."}
if target.REAL_PRINCIPAL:
    # A real person's login (target.py): their own name and address, and nothing
    # personal made up - no gender, birthday or qualification. "real" tells the
    # staff step to give their record work facts only.
    _first, _, _last = target.PRINCIPAL_NAME.partition(" ")
    PRINCIPAL.update({"first_name": _first, "last_name": _last.strip(), "email": target.PRINCIPAL_EMAIL,
                      "gender": "", "dob": None, "qualification": "", "real": True})

# Current staff who joined after go-live: employee no -> joining date.
JOINERS = {
    "EMP-030": date(2024, 6, 3),    # third Computer Science post, new
    "EMP-115": date(2024, 7, 1),    # IT Administrator, new post
    "EMP-016": date(2024, 11, 4),   # replaced F-ENG (left Oct 2024)
    "EMP-122": date(2025, 1, 6),    # replaced F-SEC
    "EMP-119": date(2025, 4, 1),    # replaced F-DRV
    "EMP-046": date(2025, 6, 2),    # replaced F-PHY
    "EMP-021": date(2025, 6, 2),    # replaced F-HIN (retired)
    "EMP-106": date(2025, 9, 1),    # replaced F-ACC
    "EMP-032": date(2026, 6, 1),    # replaced F-CS
    "EMP-052": date(2026, 6, 1),    # replaced F-ECO
}

# People who left. Employee numbers continue the school's own series.
FORMER = [
    {"employee_no": "EMP-057", "first_name": "Anjali", "last_name": "Menon", "gender": "female",
     "designation": "Teacher — English", "joining": date(2019, 6, 3), "lwd": date(2024, 10, 31),
     "kind": "resignation", "submitted_on": date(2024, 9, 30), "notice_days": 30,
     "reason": "Relocating to Mumbai with family"},
    {"employee_no": "EMP-058", "first_name": "Ravi", "last_name": "Kulkarni", "gender": "male",
     "designation": "Teacher — Physics", "joining": date(2018, 6, 4), "lwd": date(2025, 3, 31),
     "kind": "resignation", "submitted_on": date(2025, 2, 14), "notice_days": 30,
     "reason": "Joined a PU college as lecturer"},
    {"employee_no": "EMP-059", "first_name": "Shobha", "last_name": "Pandey", "gender": "female",
     "designation": "Senior Teacher — Hindi", "joining": date(2009, 6, 1), "lwd": date(2025, 5, 31),
     "kind": "retirement", "submitted_on": date(2025, 2, 28), "notice_days": 90,
     "reason": "Superannuation at 60"},
    {"employee_no": "EMP-060", "first_name": "Karthik", "last_name": "Reddy", "gender": "male",
     "designation": "Teacher — Computer Science", "joining": date(2021, 6, 1), "lwd": date(2026, 3, 31),
     "kind": "resignation", "submitted_on": date(2026, 2, 20), "notice_days": 30,
     "reason": "Moving to an IT role"},
    {"employee_no": "EMP-061", "first_name": "Preethi", "last_name": "Nagaraj", "gender": "female",
     "designation": "Teacher — Economics", "joining": date(2020, 6, 1), "lwd": date(2026, 5, 31),
     "kind": "resignation", "submitted_on": date(2026, 4, 24), "notice_days": 30,
     "reason": "Higher studies (M.Phil.)"},
    {"employee_no": "EMP-123", "first_name": "Mahesh", "last_name": "Gowda", "gender": "male",
     "designation": "Accountant", "joining": date(2017, 7, 3), "lwd": date(2025, 8, 31),
     "kind": "resignation", "submitted_on": date(2025, 7, 25), "notice_days": 30,
     "reason": "Better offer closer to home"},
    {"employee_no": "EMP-124", "first_name": "Nagaraj", "last_name": "Shetty", "gender": "male",
     "designation": "Bus Driver", "joining": date(2022, 4, 1), "lwd": date(2025, 3, 31),
     "kind": "contract_end", "submitted_on": date(2025, 3, 1), "notice_days": 30,
     "reason": "Contract not renewed"},
    {"employee_no": "EMP-125", "first_name": "Suresh", "last_name": "Naik", "gender": "male",
     "designation": "Security Guard", "joining": date(2023, 2, 1), "lwd": date(2024, 12, 31),
     "kind": "termination", "submitted_on": date(2024, 12, 16), "notice_days": 15,
     "reason": "Repeatedly absent from night duty after written warnings"},
]

# Leaving now: resignation accepted, still serving notice.
IN_PROGRESS_EXIT = {"employee_no": "EMP-114", "kind": "resignation", "submitted_on": date(2026, 11, 16),
                    "notice_days": 30, "lwd": date(2026, 12, 15), "decided_on": date(2026, 11, 19),
                    "reason": "Moving to Pune with family"}

# Promotions and moves since go-live; each row's "to" is the person's designation today.
PROMOTIONS = [
    {"employee_no": "EMP-102", "effective": date(2025, 4, 1), "from_designation": "Senior Teacher — Mathematics",
     "to_designation": "Academic Coordinator", "from_department": "Mathematics", "to_department": "Academics",
     "order_no": "GVS/HR/2025/014", "reason": "Promoted to coordinate Classes 6 to 10"},
    {"employee_no": "EMP-017", "effective": date(2025, 6, 1), "from_designation": "Teacher — Hindi",
     "to_designation": "Senior Teacher — Hindi", "order_no": "GVS/HR/2025/031",
     "reason": "Head of Hindi after Mrs. Shobha Pandey's retirement"},
    {"employee_no": "EMP-007", "effective": date(2026, 4, 1), "from_designation": "Teacher — Science",
     "to_designation": "Senior Teacher — Science", "order_no": "GVS/HR/2026/009",
     "reason": "Promoted on the annual review"},
    {"employee_no": "EMP-110", "effective": date(2025, 11, 3), "from_department": "Chemistry Lab",
     "to_department": "Physics Lab", "order_no": "GVS/HR/2025/058",
     "reason": "Moved to the Physics lab when its assistant post fell vacant"},
]

SENIOR_SUBJECTS = ("Physics", "Chemistry", "Biology", "Economics", "Accountancy", "Business Studies")
PRIMARY_SUBJECTS = ("Environmental Studies", "Art & Craft", "Music & Rhymes", "Physical Education")


def department_of(designation: str, employee_no: str = "") -> str:
    d = designation
    if "—" in d:
        subj = d.split("—", 1)[1].strip()
        return {"Physics": "Science", "Chemistry": "Science", "Biology": "Science", "Science": "Science",
                "Hindi": "Languages", "Sanskrit": "Languages", "Economics": "Commerce", "Accountancy": "Commerce",
                "Business Studies": "Commerce", "Environmental Studies": "Primary", "Art & Craft": "Arts",
                "Music & Rhymes": "Arts", "Social Science": "Social Science"}.get(subj, subj)
    return {"Principal": "Administration", "Vice Principal": "Administration", "Academic Coordinator": "Academics",
            "Administrative Officer": "Administration", "Accountant": "Accounts", "Front Office Executive": "Front Office",
            "Librarian": "Library", "Lab Assistant": "Laboratory", "School Nurse": "Health & Wellness",
            "Counsellor": "Health & Wellness", "IT Administrator": "IT", "Transport In-charge": "Transport",
            "Bus Driver": "Transport", "Security Guard": "Security", "Housekeeping Staff": "Housekeeping",
            "Ayah": "Primary", "Office Assistant": "Administration", "Electrician": "Maintenance",
            "Gardener": "Maintenance"}.get(d, "Administration")


def category_of(designation: str) -> str:
    if "Teacher" in designation:
        return "Teaching"
    if designation in ("Principal", "Vice Principal", "Academic Coordinator", "Administrative Officer"):
        return "Administration"
    if designation in ("Bus Driver", "Security Guard", "Housekeeping Staff", "Ayah", "Office Assistant", "Electrician", "Gardener"):
        return "Support"
    return "Non-Teaching"


def grade_of(designation: str) -> str:
    """Pay scale name for a designation."""
    if designation in ("Principal", "Vice Principal"):
        return "Leadership"
    if designation in ("Academic Coordinator", "Administrative Officer", "Accountant", "Counsellor",
                       "IT Administrator", "Librarian", "Front Office Executive", "School Nurse", "Transport In-charge"):
        return "Administrative Staff"
    if designation in ("Lab Assistant",) + ("Bus Driver", "Security Guard", "Housekeeping Staff", "Ayah", "Office Assistant", "Electrician", "Gardener"):
        return "Support Staff"
    subj = designation.split("—", 1)[1].strip() if "—" in designation else ""
    if designation.startswith("Senior Teacher") or subj in SENIOR_SUBJECTS:
        return "PGT (Post Graduate Teacher)"
    if subj in PRIMARY_SUBJECTS:
        return "PRT (Primary Teacher)"
    return "TGT (Trained Graduate Teacher)"


# Basic pay today (2026-27) by designation: (low, high); seniority picks the point.
BASIC_2026 = {
    "Principal": (98000, 98000), "Vice Principal": (72000, 72000), "Academic Coordinator": (52000, 58000),
    "Administrative Officer": (38000, 38000), "Accountant": (27000, 31000), "Front Office Executive": (17500, 19500),
    "Librarian": (24500, 24500), "Lab Assistant": (13500, 15500), "School Nurse": (19500, 19500),
    "Counsellor": (31000, 31000), "IT Administrator": (29000, 29000), "Transport In-charge": (21500, 21500),
    "Bus Driver": (11800, 12600), "Security Guard": (10400, 11000),
    "Housekeeping Staff": (10200, 10800), "Ayah": (10400, 11200), "Office Assistant": (12500, 13500),
    "Electrician": (15500, 15500), "Gardener": (10200, 10200),
}
SCALES = [  # name, basic_min, basic_max, increment %, notes
    ("Leadership", 60000, 120000, 6, "Principal and Vice Principal"),
    ("PGT (Post Graduate Teacher)", 36000, 75000, 6, "Classes 11-12 subjects and heads of subject"),
    ("TGT (Trained Graduate Teacher)", 26000, 55000, 6, "Classes 6-10"),
    ("PRT (Primary Teacher)", 21000, 42000, 5, "Pre-primary and primary, activity subjects"),
    ("Administrative Staff", 16000, 65000, 5, "Office, accounts, library, wellness"),
    ("Support Staff", 9000, 20000, 5, "Drivers, guards, lab assistants"),
]


def basic_2026(designation: str, years: float) -> int:
    """Basic pay in 2026-27 for someone with ``years`` of service."""
    if designation in BASIC_2026:
        lo, hi = BASIC_2026[designation]
        return int(round((lo + (hi - lo) * min(years, 15) / 15) / 100) * 100)
    grade = grade_of(designation)
    lo, hi = {"PGT (Post Graduate Teacher)": (38000, 60000), "TGT (Trained Graduate Teacher)": (28000, 46000),
              "PRT (Primary Teacher)": (22500, 36000)}[grade]
    bump = 4000 if designation.startswith("Senior Teacher") else 0
    return int(round((lo + (hi - lo) * min(years, 15) / 15 + bump) / 100) * 100)


def window(ctx: Ctx, staff_row: dict) -> tuple[date, date | None]:
    """(first day, last working day or None) of someone's employment."""
    prof = staff_row.get("profile") or {}
    j = prof.get("joiningDate")
    joined = date.fromisoformat(j) if j else date(2015, 6, 1)
    leaving = (prof.get("leaving") or {}).get("date")
    return joined, (date.fromisoformat(leaving) if leaving else None)


def staff_rows(ctx: Ctx) -> list[dict]:
    """Green Valley's own staff (not QA fixtures), with their profile."""
    return ctx.dicts("""SELECT id, employee_no, first_name, coalesce(last_name,'') AS last_name, designation, status,
                               user_id, email, phone, profile
                          FROM staff WHERE school_id=%s AND employee_no ~ '^EMP-[0-9]{3}$'
                         ORDER BY employee_no""", (ctx.school,))
