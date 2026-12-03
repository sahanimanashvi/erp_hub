"""How the Staff / HR reports read a member of staff (Principal BUG-234, BUG-235).

One place for the three things the reports showed differently from the Staff
screen:

- **Department.** A staff record keeps it in its profile (``profile.department``),
  which every staff form writes (Add Teacher, HR, bulk upload) and the Staff
  screen, its filters and ID cards read. The reports' Department column and
  card read the same key; a stray phone number typed into it is not a
  department.
- **Designation.** The Staff screen and its filters show ``profile.role`` when a
  record has one, else the designation column; the reports do the same, so the
  Designation dropdown and the table agree.
- **Employee number.** Records were numbered by hand ("001", "002") before the
  ERP issued its own ``EMP-<n>``, so one table read "EMP-2, 001, 002". A number
  made only of digits, with or without the EMP- prefix, is shown in one form,
  ``EMP-002``. Anything else (a school's own scheme, "T-17") is shown as stored,
  and so is a number whose tidy form would be the same as another person's, so
  two people are never shown with one number.
"""

from __future__ import annotations

import re
from collections import Counter

_DIGITS_NO = re.compile(r"^(?:EMP)?[\s\-_/#]*0*(\d{1,6})$", re.IGNORECASE)
_PHONE_LIKE = re.compile(r"^\+?[\d\s-]{6,}$")


def _profile(x: dict) -> dict:
    p = x.get("profile")
    return p if isinstance(p, dict) else {}


def department(x: dict) -> str:
    """The department on a staff record, or "" when it has none."""
    p = _profile(x)
    for key in ("department", "dept", "departmentName", "department_name"):
        v = p.get(key)
        if isinstance(v, str) and v.strip() and not _PHONE_LIKE.match(v.strip()):
            return " ".join(v.split())
    return ""


def designation(x: dict) -> str:
    """The designation as the Staff screen shows it: the role, else the column."""
    for v in (_profile(x).get("role"), x.get("designation")):
        if isinstance(v, str) and v.strip():
            return " ".join(v.split())
    return ""


def tidy_employee_no(raw) -> str:
    """``EMP-<3 digits>`` for a number made of digits, else the number as stored."""
    s = str(raw or "").strip()
    m = _DIGITS_NO.match(s)
    if m:
        return f"EMP-{int(m.group(1)):03d}"
    return s


def employee_numbers(staff: list[dict]) -> dict[str, str]:
    """Each staff id's number as the reports show it; a tidy form two people
    would share is not used for either of them."""
    tidy = {str(x.get("id")): tidy_employee_no(x.get("employee_no")) for x in staff}
    taken = Counter(v for v in tidy.values() if v)
    out: dict[str, str] = {}
    for x in staff:
        sid = str(x.get("id"))
        raw = str(x.get("employee_no") or "").strip()
        out[sid] = (tidy[sid] if taken[tidy[sid]] == 1 else raw) or "—"
    return out


def _eq(a: str, b: str) -> bool:
    return " ".join(str(a or "").split()).lower() == " ".join(str(b or "").split()).lower()


def filter_roster(staff: list[dict], filters: dict) -> list[dict]:
    """By designation (as shown, or the column), department and status."""
    out = staff
    want = str(filters.get("designation") or "").strip()
    if want:
        out = [x for x in out if _eq(designation(x), want) or _eq(x.get("designation") or "", want)]
    dept = str(filters.get("department") or "").strip()
    if dept:
        out = [x for x in out if _eq(department(x), dept)]
    status = str(filters.get("status") or "").strip()
    if status:
        out = [x for x in out if _eq(x.get("status") or "active", status)]
    return out
