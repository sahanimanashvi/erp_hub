"""Rules a generic module record must meet before it is stored.

``/api/erp/records/{module}`` stores any JSON object the screen defines, so the
form's own checks were the only ones. Records a person relies on later are
checked here, by module, on create and (on the merged record) on edit:

``visitors`` (Front Office > Visitors), Principal BUG-116 to BUG-119:
  - the phone is a 10-digit Indian mobile number;
  - the visit has a date (today when none is sent), not in the future; the in
    time is not later than now
    on today's date; the out time is after the in time;
  - one person (same phone, else same name) is not in two visits at once on a
    date: not at the same in time, not inside another of their visits, and not
    again while one of their visits that day has no out time (BUG-118);
  - an ID proof type is one of the list, and an ID number goes with it.

``service-requests`` (Front Office > Service Requests), BUG-121: the date the
request was raised (today when none is sent), not in the future.

``fin-account`` (Finance > Create Finance Account), BUG-241 to BUG-243: a name
of at most 80 characters, and an opening balance that is a number from 0 to
one lakh crore (money the account holds; an overdraft is a loan, not a negative
opening). ``fin-head`` (Income And Expense Head): a name of at most 80
characters. ``fin-transfer`` (Account Balance Transfer): an amount above 0.

``check`` may fill such a missing date into ``data``, which is then stored.

On an edit a rule applies only when the edit changes a field it reads
(``changed_fields``): an old record is never refused for a value nobody
touched.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta

from skolar_common.exceptions import ValidationError

from app.payroll_engine import STATUTORY_LABELS, rule_covered_heads
from app.school_clock import school_now

VISITOR_ID_TYPES = ("Aadhaar", "PAN", "Driving Licence", "Voter ID", "Passport", "Employee ID", "Other")
_MOBILE = re.compile(r"[6-9][0-9]{9}")
_TIME = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")


def _day(value, label: str) -> date | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise ValidationError(f"{label} is not a date.") from None


def _time(value, label: str) -> str | None:
    if value in (None, ""):
        return None
    t = str(value)[:5]
    if not _TIME.fullmatch(t):
        raise ValidationError(f"{label} is not a time.")
    return t


def _phone_key(value) -> str:
    """A mobile number as its last ten digits: a visit logged before the
    digits-only rule may hold "+91 98765 43210" for the 9876543210 typed now."""
    digits = re.sub(r"\D", "", str(value or ""))
    return digits[-10:] if len(digits) >= 10 else digits


def _same_person(a: dict, b: dict) -> bool:
    pa, pb = _phone_key(a.get("phone")), _phone_key(b.get("phone"))
    if pa and pb:
        return pa == pb
    na, nb = " ".join(str(a.get("name") or "").lower().split()), " ".join(str(b.get("name") or "").lower().split())
    return bool(na) and na == nb


def same_value(a, b) -> bool:
    """Whether a field holds what it held: 5000 and "5000.0" are one amount,
    " Ravi " and "Ravi" one name, None and "" both nothing."""
    if a in (None, "") and b in (None, ""):
        return True
    try:
        return float(a) == float(b)
    except (TypeError, ValueError):
        pass
    if isinstance(a, str) and isinstance(b, str):
        return a.strip() == b.strip()
    return a == b


def changed_fields(before: dict, after: dict) -> set[str]:
    """The fields an edit changes. An edit is checked on these only, so an old
    record is never refused for a value nobody touched (an office correcting a
    phone number is not stopped by an opening balance saved before the rule)."""
    return {k for k in set(before) | set(after) if not same_value(before.get(k), after.get(k))}


class _Scope:
    """Which of a record's rules apply: all of them on create, on an edit only
    those reading a field the edit changes."""

    def __init__(self, changed: set[str] | None) -> None:
        self.changed = changed

    def __call__(self, *fields: str) -> bool:
        return self.changed is None or bool(self.changed.intersection(fields))


def check_visitor(data: dict, *, creating: bool, same_day: list[dict], now: datetime | None = None,
                  changed: set[str] | None = None) -> None:
    """``same_day``: the other visitor records of the same visit date.
    ``changed``: on an edit, the fields it changes (None: check everything)."""
    on = _Scope(None if creating else changed)
    now = now or school_now()
    today = now.date()
    phone = str(data.get("phone") or "").strip()
    if on("phone") and phone and not _MOBILE.fullmatch(phone):
        raise ValidationError("Enter the visitor's 10-digit mobile number, digits only.")
    visit = _day(data.get("visit_date"), "Visit date") if on("visit_date", "in_time", "name", "phone") else None
    if visit is None and creating:
        # A client that sends no date (the app's older build) is logging a
        # visitor now: today is the visit date.
        visit = today
        data["visit_date"] = today.isoformat()
    if on("visit_date") and visit is not None and visit > today:
        raise ValidationError("The visit date cannot be in the future.")
    times = on("visit_date", "in_time", "out_time", "name", "phone")
    t_in = _time(data.get("in_time"), "In time") if times else None
    t_out = _time(data.get("out_time"), "Out time") if on("in_time", "out_time") else None
    if on("visit_date", "in_time") and visit == today and t_in and t_in > (now + timedelta(minutes=5)).strftime("%H:%M"):
        raise ValidationError("The in time cannot be later than now.")
    if on("in_time", "out_time") and t_in and t_out and t_out <= t_in:
        raise ValidationError("The out time has to be after the in time.")
    if on("id_type", "id_number"):
        id_type = str(data.get("id_type") or "").strip()
        if id_type and id_type not in VISITOR_ID_TYPES:
            raise ValidationError(f"ID proof is one of: {', '.join(VISITOR_ID_TYPES)}.")
        if id_type and not str(data.get("id_number") or "").strip():
            raise ValidationError(f"Enter the {id_type} number.")
    if visit is None or not on("visit_date", "in_time", "name", "phone"):
        return
    # One person is in one visit at a time (Principal BUG-118). Each visit runs
    # from its in time to its out time, and one with no out time is still open:
    # it runs to the end of that day. A new visit that overlaps another visit of
    # the same person is refused, whichever of the two began first. The earlier
    # rule only looked forward from an open visit, so the same person could be
    # logged in again at an earlier time, or inside a visit that had an out time.
    t_out_all = _time(data.get("out_time"), "Out time") if times else None
    who = data.get("name") or "This visitor"
    when = "today" if visit == today else "on this date"
    for other in same_day:
        if not _same_person(data, other):
            continue
        o_in = str(other.get("in_time") or "")[:5]
        o_out = str(other.get("out_time") or "")[:5]
        if t_in and o_in == t_in:
            raise ValidationError(f"{who} is already logged in at {t_in} on this date.")
        if not t_in or not o_in:
            # A visit with no in time cannot be placed: an open one still blocks.
            overlaps = not o_out
        else:
            overlaps = t_in < (o_out or "24:00") and o_in < (t_out_all or "24:00")
        if not overlaps:
            continue
        if not o_out:
            raise ValidationError(
                f"{who} is still checked in from {o_in or 'earlier'} {when}. "
                "Give that visit an out time first."
            )
        raise ValidationError(
            f"{who} is already logged in from {o_in} to {o_out} {when}, which overlaps this visit."
        )


def check_service_request(data: dict, *, creating: bool, now: datetime | None = None,
                          changed: set[str] | None = None) -> None:
    if not _Scope(None if creating else changed)("requested_on"):
        return
    today = (now or school_now()).date()
    raised = _day(data.get("requested_on"), "Request date")
    if raised is None and creating:
        raised = today  # raised now, when the client sends no date
        data["requested_on"] = today.isoformat()
    if raised is not None and raised > today:
        raise ValidationError("The request date cannot be in the future.")


NAME_MAX = 80
AMOUNT_MAX = 1_000_000_000_000  # one lakh crore: anything larger is a typo


def _name(data: dict, label: str) -> None:
    name = " ".join(str(data.get("name") or "").split())
    if not name:
        raise ValidationError(f"{label} is required.")
    if len(name) > NAME_MAX:
        raise ValidationError(f"{label} can be at most {NAME_MAX} characters.")


def _amount(value, label: str, *, allow_zero: bool) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        raise ValidationError(f"{label} must be a number.") from None
    if n != n or n in (float("inf"), float("-inf")):
        raise ValidationError(f"{label} must be a number.")
    if n < 0 or (n == 0 and not allow_zero):
        raise ValidationError(f"{label} must be {'0 or more' if allow_zero else 'more than 0'}.")
    if n > AMOUNT_MAX:
        raise ValidationError(f"{label} is too large.")
    return n


def check_finance_account(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    on = _Scope(None if creating else changed)
    if on("name"):
        _name(data, "Account name")
    if on("balance"):
        _amount(data.get("balance"), "Opening balance", allow_zero=True)


def check_finance_head(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    if _Scope(None if creating else changed)("name"):
        _name(data, "Head name")


def check_finance_transfer(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    if _Scope(None if creating else changed)("amount"):
        _amount(data.get("amount"), "Amount", allow_zero=False)


# ---- Transport (Principal BUG-248 to BUG-252, BUG-255) -----------------------
# The same shapes as portals/principal/lib/transport-rules.ts.
SEATS_MAX = 100
_VEHICLE = re.compile(r"[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}")
_BHARAT = re.compile(r"[0-9]{2}BH[0-9]{4}[A-Z]{1,2}")
_LICENCE = re.compile(r"[A-Z]{2}[0-9]{13}")
# A driver is an adult (the youngest a licence is issued at) and not past the
# age a school would put at the wheel of a bus; 10000000000 was saved as an age
# (Principal BUG-043).
DRIVER_AGE_MIN, DRIVER_AGE_MAX = 18, 70
_NAME_JUNK = {"test", "testing", "dummy", "demo", "sample", "abc", "abcd", "xyz", "xxx", "asdf", "qwerty",
              "na", "n/a", "nil", "none", "null"}


def norm_code(v) -> str:
    """A registration or licence number without its spacing: "ka-01 ab 1234" is KA01AB1234."""
    return re.sub(r"[\s-]", "", str(v or "")).upper()


def norm_licence(v) -> str:
    """A licence as one code: "MH-14 2011/0012345" is MH1420110012345 (Principal BUG-042)."""
    return re.sub(r"[\s\-/.]", "", str(v or "")).upper()


def _blankish(v) -> bool:
    return str(v or "").strip().upper() in ("", "N/A")


# Characters no name a school types needs: what a held-down shift row, a
# pasted script or a test string leaves behind ("@@@", "<b>", "$%^&").
_NAME_SYMBOLS = re.compile(r"[@$%^*!?<>{}\[\]|\\~`=;\"_]")
_VOWELLESS_WORD = re.compile(r"(?i)\b[b-df-hj-np-tv-xz]{5,}\b")
_LETTER_RUN = re.compile(r"(?i)([a-z])\1{3,}|([a-z]{2})\2{2,}")
# Five keys in a row along a keyboard row or the alphabet: "asdfg", "qwert", "abcde".
_KEY_RUNS = ("qwertyuiop", "asdfghjkl", "zxcvbnm", "abcdefghijklmnopqrstuvwxyz")


def _keyboard_run(n: str) -> bool:
    letters = re.sub(r"[^a-z]", "", n.lower())
    return any(row[i:i + 5] in letters for row in _KEY_RUNS for i in range(len(row) - 4))


def name_problem(value, label: str, *, max_len: int = NAME_MAX, min_len: int = 2) -> str | None:
    """What is wrong with a name people read on a list, or None.

    Has letters, starts with a letter or digit, no stray symbols, is not a
    placeholder, a key held down ("aaaa", "Busssss", "jkjkjk"), a keyboard run
    ("asdfgh", "qwert") or a run with no vowel ("sdfgh"), and fits between ``min_len`` and ``max_len`` characters.
    "3M", "TV" and "Bus Fee - Zone A" pass. Principal BUG-251, BUG-266.
    """
    n = " ".join(str(value or "").split())
    if not n:
        return f"{label} is required."
    if len(n) > max_len:
        return f"{label} can be at most {max_len} characters."
    if len(n) < min_len:
        return f"{label} needs at least {min_len} characters."
    letters = re.sub(r"[^A-Za-z]", "", n)
    squeezed = re.sub(r"\s", "", n.lower())
    if not letters or n.lower() in _NAME_JUNK or (len(squeezed) > 1 and len(set(squeezed)) == 1):
        return f"Enter a real {label.lower()}, in words."
    if _NAME_SYMBOLS.search(n) or not re.match(r"[A-Za-z0-9]", n):
        return f"{label} can use letters, digits, spaces and . , - & ' ( ) / + # only, and starts with a letter or digit."
    if _LETTER_RUN.search(n) or _VOWELLESS_WORD.search(n) or _keyboard_run(n):
        return f"Enter a real {label.lower()}, in words."
    return None


def check_real_name(value, label: str, *, max_len: int = NAME_MAX, min_len: int = 2) -> None:
    """A name people read on a list: has letters, is not a placeholder, fits."""
    why = name_problem(value, label, max_len=max_len, min_len=min_len)
    if why:
        raise ValidationError(why)


def check_vehicle(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    on = _Scope(None if creating else changed)
    if on("name") and not str(data.get("name") or "").strip():
        raise ValidationError("Name is required.")
    if on("number"):
        v = norm_code(data.get("number"))
        if not v:
            raise ValidationError("Vehicle number is required.")
        if not (_VEHICLE.fullmatch(v) or _BHARAT.fullmatch(v)):
            raise ValidationError("Enter the registration number as on the RC, like KA01AB1234 or 22BH1234AB.")
    if on("seats"):
        try:
            seats = int(str(data.get("seats")).strip())
        except (TypeError, ValueError):
            raise ValidationError("Seats must be a whole number greater than zero.") from None
        if seats < 1:
            raise ValidationError("Seats must be a whole number greater than zero.")
        if seats > SEATS_MAX:
            raise ValidationError(f"Seats can be at most {SEATS_MAX}.")
    # The conductor / attendant who rides the bus, shown to parents with the
    # driver (Parent BUG-083). Both optional; checked when given.
    if on("attendantName") and not _blankish(data.get("attendantName")):
        check_real_name(data.get("attendantName"), "Attendant's name")
    if on("attendantPhone"):
        check_mobile(data.get("attendantPhone"), "attendant's phone")


def check_mobile(value, label: str) -> None:
    """An Indian mobile number, with or without +91; blank (or "N/A") is none."""
    if _blankish(value):
        return
    digits = re.sub(r"\D", "", str(value))
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if not _MOBILE.fullmatch(digits):
        raise ValidationError(f"Enter the {label} as a 10-digit mobile number.")


def check_driver(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """Checks a driver and writes the licence and Aadhaar as one code each, so
    every client stores the same spelling (Principal BUG-042)."""
    on = _Scope(None if creating else changed)
    if on("name") and not str(data.get("name") or "").strip():
        raise ValidationError("Name is required.")
    if on("license"):
        v = norm_licence(data.get("license"))
        if not v:
            raise ValidationError("Driving licence no. is required.")
        if not _LICENCE.fullmatch(v):
            raise ValidationError("Enter the licence number as on the licence: 2 letters and 13 digits, like KA0120190012345.")
        data["license"] = v
    # Identity proof (Principal BUG-351): the forms require it for a new
    # driver; the API checks its shape whenever one is given, and does not
    # refuse its absence, which the installed app (no Aadhaar box yet) sends.
    if on("aadhaar") and not _blankish(data.get("aadhaar")):
        v = re.sub(r"[\s-]", "", str(data.get("aadhaar") or ""))
        if not re.fullmatch(r"[2-9][0-9]{11}", v):
            raise ValidationError("An Aadhaar number is 12 digits and does not start with 0 or 1.")
        data["aadhaar"] = v
    # Every form asks for the age, so a new driver without one is refused (BUG-043).
    if creating and _blankish(data.get("age")):
        raise ValidationError("Age is required.")
    if on("age") and not _blankish(data.get("age")):
        a = str(data.get("age")).strip()
        if not a.isdigit() or not DRIVER_AGE_MIN <= int(a) <= DRIVER_AGE_MAX:
            raise ValidationError(f"Age must be a whole number from {DRIVER_AGE_MIN} to {DRIVER_AGE_MAX}.")
        data["age"] = str(int(a))
    if on("phone"):
        check_mobile(data.get("phone"), "driver's phone")


# ---- Purchase orders (Procurement; Principal BUG-267, sheet round 11 BUG-146..150)
PO_QTY_MAX = 100_000
PO_COST_MAX = 10_000_000  # one crore a unit: anything larger is a typo
# An order's own life, apart from whether it is paid (BUG-147): drafted, sent
# for approval, approved (placed with the supplier), goods partly or fully in,
# or called off. Payment is ``payment_status`` (PO_PAYMENT_STATUSES).
PO_STATUSES = ("Draft", "Pending Approval", "Approved", "Partially Received", "Completed", "Cancelled")
# What orders saved before BUG-147 hold, and the Android app still offers:
# accepted, and read as the status they meant ("Paid" also means paid).
PO_LEGACY_STATUSES = {"Ordered": "Approved", "Received": "Completed", "Paid": "Completed"}
PO_PAYMENT_STATUSES = ("Unpaid", "Partially Paid", "Paid")
# Goods are received only against an order the school has placed.
PO_RECEIVING = ("Approved", "Partially Received")
PO_LINES_MAX = 50
PO_AHEAD_DAYS = 730


def po_status(data: dict | None) -> str:
    """The order's status in the BUG-147 words, an older order's mapped."""
    s = str((data or {}).get("status") or "").strip()
    return PO_LEGACY_STATUSES.get(s, s)


def po_lines(data: dict | None) -> list[dict] | None:
    """The item lines of an order with several items (BUG-146), or None for an
    order saved with one ``item`` / ``quantity`` / ``unit_cost``."""
    items = (data or {}).get("items")
    return items if isinstance(items, list) else None


def po_ref(record_id) -> str:
    """The number a purchase order is known by: PO- and its id's first 8 hex."""
    return "PO-" + str(record_id).replace("-", "")[:8].upper()


def _whole(value, label: str, *, low: int, high: int) -> int:
    try:
        f = float(value)
    except (TypeError, ValueError):
        raise ValidationError(f"{label} must be a whole number of {low} or more.") from None
    if f != f or f in (float("inf"), float("-inf")) or f != int(f) or f < low:
        raise ValidationError(f"{label} must be a whole number of {low} or more.")
    if f > high:
        raise ValidationError(f"{label} can be at most {high:,}.")
    return int(f)


def received_by_line(lines: list[dict] | None) -> dict[str, tuple[str, int]]:
    out: dict[str, tuple[str, int]] = {}
    for i, line in enumerate(lines or []):
        if isinstance(line, dict):
            key = str(line.get("id") or f"#{i}")
            try:
                got = int(float(line.get("received") or 0))
            except (TypeError, ValueError):
                got = 0
            out[key] = (" ".join(str(line.get("product") or "").split()).lower(), got)
    return out


def po_received(data: dict | None) -> dict[str, tuple[str, int]]:
    """What each line of an order has received, by line id. An order saved
    with one item is one line, "#0", fully received once it was marked
    Received or Paid (the portal reads it the same way)."""
    if po_lines(data) is not None:
        return received_by_line(po_lines(data))
    item = " ".join(str((data or {}).get("item") or "").split()).lower()
    if not item:
        return {}
    try:
        qty = int(float((data or {}).get("quantity") or 0))
    except (TypeError, ValueError):
        qty = 0
    return {"#0": (item, qty if (data or {}).get("status") in ("Received", "Paid") else 0)}


def check_purchase_order(data: dict, *, creating: bool, now: datetime | None = None,
                         changed: set[str] | None = None, before: dict | None = None) -> None:
    """A whole quantity of 1 or more, a unit cost of 0 or more, an expected
    delivery that is a date and not already past, and one of the statuses.

    An order with several items (``items``, BUG-146) is held to the same per
    line, and to what it has received: never more than ordered, never less
    than it had (a return is a stock out), and only once the order is
    approved - a receipt becomes stock (records.py adds the Product Inventory
    In rows)."""
    on = _Scope(None if creating else changed)
    lines = po_lines(data)
    if lines is None:
        if on("quantity"):
            _whole(data.get("quantity"), "Quantity", low=1, high=PO_QTY_MAX)
        if on("unit_cost"):
            if data.get("unit_cost") in (None, ""):
                raise ValidationError("Unit cost is required.")
            cost = _amount(data.get("unit_cost"), "Unit cost", allow_zero=True)
            if cost > PO_COST_MAX:
                raise ValidationError(f"Unit cost can be at most {PO_COST_MAX:,}.")
    elif on("items", "status"):
        if not lines:
            raise ValidationError("Add at least one item to the purchase order.")
        if len(lines) > PO_LINES_MAX:
            raise ValidationError(f"A purchase order can have at most {PO_LINES_MAX} items.")
        for n, line in enumerate(lines, 1):
            if not isinstance(line, dict):
                raise ValidationError(f"Item {n} is not an item.")
            check_real_name(line.get("product"), f"Item {n}")
            qty = _whole(line.get("quantity"), f"Item {n}: quantity", low=1, high=PO_QTY_MAX)
            if line.get("unit_cost") in (None, ""):
                raise ValidationError(f"Item {n}: unit cost is required.")
            cost = _amount(line.get("unit_cost"), f"Item {n}: unit cost", allow_zero=True)
            if cost > PO_COST_MAX:
                raise ValidationError(f"Item {n}: unit cost can be at most {PO_COST_MAX:,}.")
            if line.get("tax_rate") not in (None, ""):
                rate = _amount(line.get("tax_rate"), f"Item {n}: tax rate", allow_zero=True)
                if rate > 100:
                    raise ValidationError(f"Item {n}: a tax rate is at most 100%.")
            got = 0 if line.get("received") in (None, "") else _whole(line.get("received"), f"Item {n}: received", low=0, high=PO_QTY_MAX)
            if got > qty:
                raise ValidationError(f"Item {n}: received ({got}) cannot be more than ordered ({qty}).")
        now_got = received_by_line(lines)
        had = po_received(before) if before else {}
        if creating and any(g for _, g in now_got.values()):
            raise ValidationError("Save the purchase order first, then receive goods against it.")
        for key, (product, got_before) in had.items():
            if not got_before:
                continue
            product_now, got_now = now_got.get(key, ("", 0))
            if key not in now_got or product_now != product:
                raise ValidationError("An item that has been received cannot be removed or changed.")
            if got_now < got_before:
                raise ValidationError("A received quantity cannot go down. Record a return under Product Inventory Out.")
        more = any(g > had.get(k, ("", 0))[1] for k, (_, g) in now_got.items())
        if more and po_status(before) not in PO_RECEIVING:
            raise ValidationError("Goods can be received only once the purchase order is approved.")
        if any(g for _, g in now_got.values()) and po_status(data) in ("Draft", "Pending Approval"):
            raise ValidationError("An order with goods received cannot go back to Draft or Pending Approval.")
    if on("expected_date"):
        due = _day(data.get("expected_date"), "Expected delivery")
        today = (now or school_now()).date()
        if due is not None and due < today:
            raise ValidationError("The expected delivery date cannot be in the past.")
        if due is not None and due > today + timedelta(days=PO_AHEAD_DAYS):
            raise ValidationError("The expected delivery date is more than two years away.")
    if on("category") and str(data.get("category") or "").strip():
        check_real_name(data.get("category"), "Product category", max_len=60)
    if on("status") and data.get("status") not in (None, "") \
            and data.get("status") not in PO_STATUSES and data.get("status") not in PO_LEGACY_STATUSES:
        raise ValidationError(f"Status is one of: {', '.join(PO_STATUSES)}.")
    if on("payment_status") and data.get("payment_status") not in (None, "", *PO_PAYMENT_STATUSES):
        raise ValidationError(f"Payment status is one of: {', '.join(PO_PAYMENT_STATUSES)}.")


# ---- Student store products (Inventory & Store > Store Products; BUG-152)
def check_store_product(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """A selling price (and a purchase price, when given) of 0 to one crore, and
    an opening stock and reorder level that are whole numbers of 0 or more."""
    on = _Scope(None if creating else changed)
    for key, label, required in (("price", "Selling price", True), ("cost", "Purchase price", False)):
        if on(key):
            if data.get(key) in (None, ""):
                if required:
                    raise ValidationError(f"{label} is required.")
                continue
            if _amount(data.get(key), label, allow_zero=True) > PO_COST_MAX:
                raise ValidationError(f"{label} can be at most {PO_COST_MAX:,}.")
    for key, label in (("opening", "Opening stock"), ("reorder", "Reorder level")):
        if on(key) and data.get(key) not in (None, ""):
            _whole(data.get(key), label, low=0, high=PO_QTY_MAX)


# ---- Student store orders (Inventory & Store > New Store Order; BUG-151, 152)
ORDER_STATUSES = ("Pending", "Paid", "Delivered", "Cancelled")


def check_store_order(data: dict, *, creating: bool, changed: set[str] | None = None,
                      before: dict | None = None) -> None:
    """A whole quantity of 1 or more, an amount of 0 or more, one of the
    statuses; a delivered order keeps its item and quantity, because the
    stock it took is on the Student Store's books (cancel it and the stock
    comes back, then place a new order)."""
    on = _Scope(None if creating else changed)
    if on("quantity") and data.get("quantity") not in (None, ""):
        _whole(data.get("quantity"), "Quantity", low=1, high=PO_QTY_MAX)
    if on("amount") and data.get("amount") not in (None, ""):
        _amount(data.get("amount"), "Amount", allow_zero=True)
    if on("status") and data.get("status") not in (None, "", *ORDER_STATUSES):
        raise ValidationError(f"Status is one of: {', '.join(ORDER_STATUSES)}.")
    if before and before.get("product") and before.get("status") == "Delivered" \
            and data.get("status") == "Delivered" and on("product", "item", "quantity"):
        raise ValidationError("A delivered order keeps its item and quantity. Cancel it (its stock goes back) "
                              "and place a new order.")


# ---- Work allocation (HR & Payroll > Work Allocation) ------------------------
def check_work_allocation(data: dict, *, creating: bool, now: datetime | None = None,
                          changed: set[str] | None = None) -> None:
    """A deadline, when given, is a date and not already past (sheet round 9,
    BUG-87). An old allocation whose deadline has gone is not refused for an
    edit that leaves the deadline alone."""
    on = _Scope(None if creating else changed)
    if on("deadline"):
        due = _day(data.get("deadline"), "Deadline")
        if due is not None and due < (now or school_now()).date():
            raise ValidationError("The deadline cannot be in the past.")


# ---- Salary structure (HR & Payroll > Salary Structure) ---------------------
def check_salary_structure(data: dict, rules: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """No manual PF / ESI / professional tax / TDS head while the school's
    Payroll Rules calculate it: the run would deduct it twice (sheet round 9,
    BUG-84). ``rules`` is the school's payroll_rules document, merged."""
    if not _Scope(None if creating else changed)("heads"):
        return
    covered = rule_covered_heads(list(data.get("heads") or []), rules)
    if covered:
        head, code = covered[0]
        name = head.split(" [", 1)[0].strip() or head
        raise ValidationError(
            f"{STATUTORY_LABELS[code]} is calculated by Payroll Rules, which has it switched on. "
            f"Remove the “{name}” head, or switch the rule off first."
        )


# ---- Email templates (Configuration > Email Template; Principal BUG-354) -----
_EMAIL = re.compile(r"[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}")
EMAIL_SUBJECT_MAX, EMAIL_BODY_MAX = 200, 20000


def check_email_template(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    on = _Scope(None if creating else changed)
    if on("name"):
        check_real_name(data.get("name"), "Template name")
    if on("subject"):
        subject = str(data.get("subject") or "")
        if not subject.strip():
            raise ValidationError("Subject is required.")
        if len(subject) > EMAIL_SUBJECT_MAX or "\n" in subject or "\r" in subject:
            raise ValidationError(f"The subject is one line of at most {EMAIL_SUBJECT_MAX} characters.")
    if on("fromEmail") and str(data.get("fromEmail") or "").strip() and not _EMAIL.fullmatch(str(data["fromEmail"]).strip()):
        raise ValidationError("The From email is not an email address.")
    for key, label in (("ccEmail", "Cc"), ("bccEmail", "Bcc")):
        if on(key):
            for addr in [x.strip() for x in re.split(r"[,;]", str(data.get(key) or "")) if x.strip()]:
                if not _EMAIL.fullmatch(addr):
                    raise ValidationError(f"{label}: '{addr}' is not an email address.")
    if on("body"):
        body = str(data.get("body") or "")
        if not body.strip():
            raise ValidationError("Email body is required.")
        if len(body) > EMAIL_BODY_MAX:
            raise ValidationError(f"The body can be at most {EMAIL_BODY_MAX} characters.")


# ---- Inventory setup, products and tax rules (sheet round 11) ----------------
# The same rules as portals/principal/lib/inventory.ts and the Tax Rules page.
SETUP_STATUSES = ("Active", "Inactive")
SUPPLIER_CONTACT_MIN, SUPPLIER_CONTACT_MAX = 10, 12
SUPPLIER_ADDRESS_MAX = 250
UNIT_DESC_MAX = 200
_SUPPLIER_EMAIL = re.compile(r"[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}")
_GSTIN = re.compile(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]")


def _status(data: dict, label: str) -> None:
    if str(data.get("status") or "").strip() not in ("",) + SETUP_STATUSES:
        raise ValidationError(f"{label} status is Active or Inactive.")


def check_supplier(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """A mobile of 10 to 12 digits and nothing else (BUG-138); an optional email,
    address and GST number that are real ones, and Active / Inactive (BUG-139)."""
    on = _Scope(None if creating else changed)
    if on("contact"):
        raw = str(data.get("contact") or "").strip()
        if not raw:
            raise ValidationError("The supplier's mobile number is required.")
        # Spaces, a leading + and dashes are how a number is written; letters are not.
        digits = re.sub(r"[\s\-]", "", raw).removeprefix("+")
        if not digits.isdigit():
            raise ValidationError("The supplier's mobile number takes digits only.")
        if not SUPPLIER_CONTACT_MIN <= len(digits) <= SUPPLIER_CONTACT_MAX:
            raise ValidationError(f"The supplier's mobile number is {SUPPLIER_CONTACT_MIN} to {SUPPLIER_CONTACT_MAX} digits.")
    if on("email"):
        email = str(data.get("email") or "").strip()
        if email and not _SUPPLIER_EMAIL.fullmatch(email):
            raise ValidationError("Enter the supplier's email as name@example.com, or leave it blank.")
    if on("gst"):
        gst = str(data.get("gst") or "").strip().upper()
        if gst and not _GSTIN.fullmatch(gst):
            raise ValidationError("A GST number is 15 characters, like 27AAPFU0939F1ZV.")
    if on("address") and len(str(data.get("address") or "").strip()) > SUPPLIER_ADDRESS_MAX:
        raise ValidationError(f"The address can be at most {SUPPLIER_ADDRESS_MAX} characters.")
    if on("status"):
        _status(data, "Supplier")


def check_unit(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """A unit's description fits, and its status is Active or Inactive (BUG-137)."""
    on = _Scope(None if creating else changed)
    if on("description") and len(str(data.get("description") or "").strip()) > UNIT_DESC_MAX:
        raise ValidationError(f"The description can be at most {UNIT_DESC_MAX} characters.")
    if on("status"):
        _status(data, "Unit")


def check_product(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """Every product has its own code (BUG-142); one per product is UNIQUE_BY."""
    on = _Scope(None if creating else changed)
    if on("code") and _blankish(data.get("code")):
        raise ValidationError("Product code is required.")


TAX_APPLIES_TO = ("All Products", "Specific Product", "Product Category", "Product Subcategory")
# What Applies To offered before it named products; a rule saved with one, or
# sent by an older app, still covers every product.
TAX_APPLIES_TO_OLD = ("All Plans", "Tuition", "Transport", "Other")
TAX_TYPES = ("Inclusive", "Exclusive")


def check_tax_rule(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    """A rate from 0 to 100 percent, Inclusive or Exclusive, and a product,
    category or subcategory named whenever the rule is not for All Products
    (BUG-144/145)."""
    on = _Scope(None if creating else changed)
    if on("rate"):
        rate = _amount(data.get("rate"), "Rate", allow_zero=True)
        if rate > 100:
            raise ValidationError("Rate is a percentage from 0 to 100.")
    if on("taxType") and str(data.get("taxType") or "").strip() not in ("",) + TAX_TYPES:
        raise ValidationError("Tax Type is Inclusive or Exclusive.")
    applies = str(data.get("appliesTo") or "").strip()
    if on("appliesTo") and applies not in ("",) + TAX_APPLIES_TO + TAX_APPLIES_TO_OLD:
        raise ValidationError(f"Applies To is one of: {', '.join(TAX_APPLIES_TO)}.")
    if applies in TAX_APPLIES_TO[1:] and (on("appliesTo") or on("target")) and _blankish(data.get("target")):
        what = {"Specific Product": "product", "Product Category": "category", "Product Subcategory": "subcategory"}[applies]
        raise ValidationError(f"Pick the {what} this tax rule applies to.")


# ---- SMS templates (Configuration > Sms Template; sheet round 11, BUG-156) ---
# A DLT Content Template ID, as TRAI's DLT platforms issue it, is 19 digits.
# The operator matches every SMS to its template by this id, so "ABC-12" saved
# here was a template whose every SMS would be dropped.
DLT_ID_DIGITS = 19
_DLT_ID = re.compile(rf"[0-9]{{{DLT_ID_DIGITS}}}")


def dlt_id_problem(value) -> str | None:
    v = str(value or "").strip()
    if not v:
        return "DLT Template Id is required."
    if not v.isdigit():
        return "The DLT Template Id is numbers only: no letters, spaces or symbols."
    if not _DLT_ID.fullmatch(v):
        return f"The DLT Template Id is {DLT_ID_DIGITS} digits, as DLT issued it ({len(v)} typed)."
    return None


def check_sms_template(data: dict, *, creating: bool, changed: set[str] | None = None) -> None:
    on = _Scope(None if creating else changed)
    if on("dlt"):
        problem = dlt_id_problem(data.get("dlt"))
        if problem:
            raise ValidationError(problem)


# Records a school names, where the name is what people pick it by or read on
# a bill: (field, label) or (field, label, max length, min length) held to
# check_real_name (BUG-251, BUG-260, BUG-266 to BUG-268).
NAMED: dict[str, list[tuple]] = {
    # A fee type is read on every transport bill: 3 to 50 characters (BUG-251).
    "fee-transport-fee-type": [("name", "Fee type name", 50, 3)],
    "inv-category": [("name", "Category name", 60, 2)],
    "inv-unit": [("name", "Unit name", 30, 2)],
    "inv-supplier": [("name", "Supplier name", 80, 2)],
    "purchase-orders": [("vendor", "Vendor"), ("item", "Item")],
    "orders": [("student", "Recipient"), ("item", "Item")],
    "inv-store-product": [("name", "Product name", 80, 2)],
    # Hostel Setup: the room types Rooms & Beds offers, and the blocks (BUG-260).
    "hostel-room-type": [("type", "Room type", 40, 2)],
    "hostel-block": [("name", "Block name", 60, 2)],
}
# Phone fields on such records: a 10-digit mobile when given.
# A supplier's contact is held by check_supplier: 10 to 12 digits (sheet round 11, BUG-138).
PHONES = {"orders": [("phone", "phone")]}

def _squash(v) -> str:
    return " ".join(str(v or "").split()).lower()


# One record per value in these modules: (field, how it is compared, message).
# ``field`` may be a tuple of fields; ``norm`` then takes the whole record (a fee
# type name is one per session, BUG-251).
UNIQUE_BY = {
    "transport-vehicle": ("number", norm_code, "Vehicle number {v} is already on file."),
    "cfg-email-template": ("name", _squash, "There is already a template called {v}."),
    "transport-driver": ("license", norm_licence, "Licence {v} is already on file for another driver."),
    "fee-transport-fee-type": (("name", "session"), lambda d: (_squash(d.get("name")), str(d.get("session") or "").strip()) if _squash(d.get("name")) else "",
                               "There is already a fee type called {name} for this session."),
    "inv-category": ("name", _squash, "There is already a category called {v}."),
    # One product per code (sheet round 11, BUG-142).
    "inv-product": ("code", lambda v: "" if _blankish(v) else " ".join(str(v).split()).upper(),
                    "Product code {v} is already used by another product."),
    "inv-store-product": ("name", _squash, "There is already a store product called {v}."),
    # A room type name may be set up once as AC and once as Non-AC, never twice
    # the same: Rooms & Beds tells the two apart by AC / Non-AC (sheet Pushkar BUG-168).
    "hostel-room-type": (("type", "ac"), lambda d: (_squash(d.get("type")), _squash(d.get("ac"))) if _squash(d.get("type")) else "",
                         "There is already a {name} room type with the same AC / Non-AC."),
    # One daily diary per section per day (sheet round 11, BUG-160). The Daily
    # Diary screens write through /api/erp/diary, which refuses the same and
    # names the entry to open; this is the same rule for the generic store.
    "comm-daily-diary": (("sectionId", "date", "className", "sectionName"), lambda d: _diary_key(d),
                         "There is already a daily diary for this class and section on that date. Open it to update it."),
}


def _diary_key(d: dict):
    """A diary's section and day: the section id where it has one, else its
    class and section names (entries written before ids were kept)."""
    day = str(d.get("date") or "")[:10]
    if not day:
        return ""
    if d.get("sectionId"):
        return ("id", str(d["sectionId"]), day)
    names = (_squash(d.get("className")), _squash(d.get("sectionName")))
    return ("names", *names, day) if all(names) else ""


def check_unique(module: str, data: dict, others: list[dict], *, changed: set[str] | None) -> None:
    """``others``: the module's other records. Checked when the field is set or changed."""
    spec = UNIQUE_BY.get(module)
    if not spec:
        return
    field, norm, message = spec
    fields = field if isinstance(field, tuple) else (field,)
    if changed is not None and not changed.intersection(fields):
        return
    if isinstance(field, tuple):
        v = norm(data)
        if v and any(norm(o) == v for o in others):
            raise ValidationError(message.format(v=v, name=" ".join(str(data.get(fields[0]) or "").split())))
        return
    v = norm(data.get(field))
    if v and any(norm(o.get(field)) == v for o in others):
        raise ValidationError(message.format(v=v))


def check_against_others(module: str, data: dict, others: list[dict], *, changed: set[str] | None) -> None:
    """The rules that read the module's other records: one record per value
    (UNIQUE_BY), and a product category's parent is another category the
    school has (Principal BUG-264), not a name no category holds."""
    check_unique(module, data, others, changed=changed)
    if module == "inv-category" and (changed is None or "parent" in changed or "name" in changed):
        parent = _squash(data.get("parent"))
        if parent:
            if parent == _squash(data.get("name")):
                raise ValidationError("A category cannot be its own parent.")
            if (changed is None or "parent" in changed) and parent not in {_squash(o.get("name")) for o in others}:
                raise ValidationError(f"“{' '.join(str(data.get('parent')).split())}” is not one of the school's categories. "
                                      "Pick the parent from the list.")


# Modules whose same-day records a check needs, and the date field to match on.
NEEDS_SAME_DAY = {"visitors": "visit_date"}


def check(module: str, data: dict, *, creating: bool, same_day: list[dict] | None = None,
          before: dict | None = None) -> None:
    """``before``: on an edit, the record as stored, so only what the edit
    changes is checked."""
    changed = None if creating or before is None else changed_fields(before, data)
    if module == "visitors":
        check_visitor(data, creating=creating, same_day=same_day or [], changed=changed)
    elif module == "service-requests":
        check_service_request(data, creating=creating, changed=changed)
    elif module == "fin-account":
        check_finance_account(data, creating=creating, changed=changed)
    elif module == "fin-head":
        check_finance_head(data, creating=creating, changed=changed)
    elif module == "fin-transfer":
        check_finance_transfer(data, creating=creating, changed=changed)
    elif module == "transport-vehicle":
        check_vehicle(data, creating=creating, changed=changed)
    elif module == "transport-driver":
        check_driver(data, creating=creating, changed=changed)
    elif module == "cfg-email-template":
        check_email_template(data, creating=creating, changed=changed)
    elif module == "cfg-sms-template":
        check_sms_template(data, creating=creating, changed=changed)
    elif module == "purchase-orders":
        check_purchase_order(data, creating=creating, changed=changed, before=before)
    elif module == "orders":
        check_store_order(data, creating=creating, changed=changed, before=before)
    elif module == "inv-store-product":
        check_store_product(data, creating=creating, changed=changed)
    elif module == "work-allocation":
        check_work_allocation(data, creating=creating, changed=changed)
    elif module == "inv-supplier":
        check_supplier(data, creating=creating, changed=changed)
    elif module == "inv-unit":
        check_unit(data, creating=creating, changed=changed)
    elif module == "inv-product":
        check_product(data, creating=creating, changed=changed)
    elif module == "tax-rules":
        check_tax_rule(data, creating=creating, changed=changed)
    for field, label, *limits in NAMED.get(module, []):
        if changed is None or field in changed:
            max_len = limits[0] if limits else NAME_MAX
            min_len = limits[1] if len(limits) > 1 else 2
            check_real_name(data.get(field), label, max_len=max_len, min_len=min_len)
    for field, label in PHONES.get(module, []):
        if changed is None or field in changed:
            check_mobile(data.get(field), label)
