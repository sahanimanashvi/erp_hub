"""The eight Fees & Billing reports, each from the school's own invoices,
receipts and refunds.

Six of them showed the same thing under six titles (one pending-invoice list
and one "Collection" donut), with an "Overdue" that was 55% of the
outstanding, a monthly line drawn from a seeded spread and a payment-mode split
that was a constant (Principal BUG-223, BUG-221). Each report now answers its
own question from payment-service, read with the caller's own token:

- Fee Collection Summary: billed, collected, outstanding, overdue (past due
  date), by fee head, with collection by month;
- Student Due: every student who owes, oldest due date first;
- Class-wise Due: what each class owes;
- Daily / Monthly Collection: receipts by day / by month;
- Payment Mode: receipts by mode;
- Discount / Waiver: invoices that carry a discount;
- Refund: the refund register.

Amounts in the tables are numbers, so a spreadsheet can add them (BUG-219).
Filters (BUG-222): ``date_from`` / ``date_to`` (receipts, and invoices by
issue date), ``class_id``, ``section_id``, ``payment_status`` (invoice status),
``payment_mode``.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import date

import httpx

from app.aggregator import _get
from app.settings import AnalyticsSettings

GREEN, RED = "#16a34a", "#e11d48"


def _m(v) -> float:
    try:
        return round(float(v or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _inr(v: float) -> str:
    return f"₹{v:,.0f}"


async def _all(client, url: str, token: str, params: dict | None = None, cap: int = 5000) -> list[dict]:
    out: list[dict] = []
    offset = 0
    while len(out) < cap:
        page = (await _get(client, url, token, {**(params or {}), "limit": 100, "offset": offset})) or {}
        items = page.get("items", []) if isinstance(page, dict) else (page or [])
        out.extend(items)
        if len(items) < 100:
            break
        offset += 100
    return out


async def load(client: httpx.AsyncClient, s: AnalyticsSettings, token: str, filters: dict, *, refunds: bool = False) -> dict:
    pay, erp = s.payment_service_url, s.erp_service_url
    pparams = {k: v for k, v in (("start", filters.get("date_from")), ("end", filters.get("date_to"))) if v}
    invoices, receipts, students, classes, sections, refund_rows = await asyncio.gather(
        _all(client, f"{pay}/api/payments/invoices", token),
        _all(client, f"{pay}/api/payments/payments", token, {**pparams, "status_filter": "success"}),
        _all(client, f"{erp}/api/erp/students", token),
        _all(client, f"{erp}/api/erp/classes", token),
        _all(client, f"{erp}/api/erp/sections", token),
        _all(client, f"{pay}/api/payments/refunds", token) if refunds else asyncio.sleep(0, result=[]),
    )
    class_name = {str(c.get("id")): c.get("name") or "" for c in classes}
    sec = {str(x.get("id")): x for x in sections}
    stu = {str(x.get("id")): x for x in students}

    def where(student_id) -> tuple[str, str, str]:
        st = stu.get(str(student_id or ""))
        sid = str((st or {}).get("section_id") or "")
        cid = str(sec.get(sid, {}).get("class_id") or "")
        label = f"{class_name.get(cid, '')} {sec.get(sid, {}).get('name') or ''}".strip()
        return cid, sid, label or "No class"

    def keep_student(student_id) -> bool:
        cid, sid, _ = where(student_id)
        if filters.get("section_id") and sid != str(filters["section_id"]):
            return False
        if filters.get("class_id") and cid != str(filters["class_id"]):
            return False
        return True

    d_from, d_to = filters.get("date_from"), filters.get("date_to")
    inv = [i for i in invoices if i.get("status") != "cancelled" and keep_student(i.get("student_id"))]
    if filters.get("payment_status"):
        inv = [i for i in inv if i.get("status") == filters["payment_status"]]
    if d_from:
        inv = [i for i in inv if str(i.get("issued_on") or i.get("created_at") or "")[:10] >= d_from]
    if d_to:
        inv = [i for i in inv if str(i.get("issued_on") or i.get("created_at") or "")[:10] <= d_to]
    rec = [r for r in receipts if keep_student(r.get("student_id"))]
    if filters.get("payment_mode"):
        rec = [r for r in rec if str(r.get("method") or "").lower() == str(filters["payment_mode"]).lower()]
    ref = [r for r in refund_rows if keep_student(r.get("student_id"))]
    return {"invoices": inv, "receipts": rec, "refunds": ref, "where": where}


def _due(i: dict) -> float:
    return max(0.0, _m(i.get("amount")) - _m(i.get("amount_paid")))


def _cols(*spec: tuple[str, str, bool]) -> list[dict]:
    return [{"key": k, "header": h, **({"align": "right"} if right else {})} for k, h, right in spec]


def _totals(d: dict) -> dict:
    billed = sum(_m(i.get("amount")) for i in d["invoices"])
    collected = sum(_m(i.get("amount_paid")) for i in d["invoices"])
    out = sum(_due(i) for i in d["invoices"])
    today = date.today().isoformat()
    overdue = sum(_due(i) for i in d["invoices"] if i.get("due_date") and str(i["due_date"])[:10] < today)
    return {"billed": billed, "collected": collected, "out": out, "overdue": overdue,
            "rate": round(100 * collected / billed, 1) if billed else 0.0}


def _donut(t: dict) -> dict:
    # Money in green, money owed in red (BUG-221).
    return {"type": "donut", "title": "Collected vs outstanding", "unit": "inr",
            "segments": [{"label": "Collected", "value": t["collected"]}, {"label": "Outstanding", "value": t["out"]}],
            "colors": [GREEN, RED]}


def collection_summary(d: dict) -> dict:
    t = _totals(d)
    by: dict[str, list] = defaultdict(lambda: [0.0, 0.0, 0.0, 0])
    for i in d["invoices"]:
        e = by[i.get("title") or "—"]
        e[0] += _m(i.get("amount")); e[1] += _m(i.get("amount_paid")); e[2] += _due(i); e[3] += 1
    months: dict[str, float] = defaultdict(float)
    for r in d["receipts"]:
        months[str(r.get("created_at"))[:7]] += _m(r.get("amount"))
    return {
        "summary": [
            {"label": "Total Billed", "value": _inr(t["billed"]), "note": None},
            {"label": "Total Collected", "value": _inr(t["collected"]), "note": None},
            {"label": "Outstanding", "value": _inr(t["out"]), "note": None},
            {"label": "Overdue", "value": _inr(t["overdue"]), "note": "past the due date"},
            {"label": "Collection Rate", "value": f"{t['rate']}%", "note": None},
            {"label": "Invoices", "value": len(d["invoices"]), "note": None},
        ],
        "charts": [_donut(t), {"type": "line", "title": "Collection by month", "unit": "inr",
                               "points": [{"label": k, "value": round(v)} for k, v in sorted(months.items())]}],
        "columns": _cols(("head", "Fee head", False), ("invoices", "Invoices", True), ("billed", "Billed (₹)", True),
                         ("collected", "Collected (₹)", True), ("due", "Outstanding (₹)", True)),
        "rows": sorted([{"head": k, "invoices": v[3], "billed": round(v[0], 2), "collected": round(v[1], 2), "due": round(v[2], 2)}
                        for k, v in by.items()], key=lambda r: -r["due"]),
        "live": True,
    }


def student_due(d: dict) -> dict:
    by: dict[str, dict] = {}
    for i in d["invoices"]:
        if _due(i) <= 0:
            continue
        sid = str(i.get("student_id") or i.get("recipient_user_id"))
        e = by.setdefault(sid, {"student": i.get("student_name") or "—", "class": d["where"](i.get("student_id"))[2],
                                "invoices": 0, "billed": 0.0, "paid": 0.0, "due": 0.0, "oldest": ""})
        e["invoices"] += 1; e["billed"] += _m(i.get("amount")); e["paid"] += _m(i.get("amount_paid")); e["due"] += _due(i)
        dd = str(i.get("due_date") or "")[:10]
        if dd and (not e["oldest"] or dd < e["oldest"]):
            e["oldest"] = dd
    rows = sorted(by.values(), key=lambda r: (r["oldest"] or "9999", -r["due"]))
    for r in rows:
        for k in ("billed", "paid", "due"):
            r[k] = round(r[k], 2)
    total = sum(r["due"] for r in rows)
    return {
        "summary": [{"label": "Students owing", "value": len(rows), "note": None},
                    {"label": "Total due", "value": _inr(total), "note": None},
                    {"label": "Largest due", "value": _inr(max((r["due"] for r in rows), default=0)), "note": None}],
        "charts": [],
        "columns": _cols(("student", "Student", False), ("class", "Class / Section", False), ("invoices", "Invoices", True),
                         ("billed", "Billed (₹)", True), ("paid", "Paid (₹)", True), ("due", "Due (₹)", True), ("oldest", "Oldest due date", False)),
        "rows": rows, "live": True,
    }


def class_due(d: dict) -> dict:
    by: dict[str, dict] = {}
    for i in d["invoices"]:
        label = d["where"](i.get("student_id"))[2]
        e = by.setdefault(label, {"class": label, "students": set(), "billed": 0.0, "paid": 0.0, "due": 0.0})
        e["billed"] += _m(i.get("amount")); e["paid"] += _m(i.get("amount_paid")); e["due"] += _due(i)
        if _due(i) > 0:
            e["students"].add(i.get("student_id"))
    rows = [{"class": v["class"], "owing": len(v["students"]), "billed": round(v["billed"], 2), "paid": round(v["paid"], 2),
             "due": round(v["due"], 2), "rate": f"{round(100 * v['paid'] / v['billed'], 1) if v['billed'] else 0}%"} for v in by.values()]
    rows.sort(key=lambda r: -r["due"])
    return {
        "summary": [{"label": "Classes", "value": len(rows), "note": None},
                    {"label": "Total due", "value": _inr(sum(r["due"] for r in rows)), "note": None},
                    {"label": "Most owed", "value": f"{rows[0]['class']} ({_inr(rows[0]['due'])})" if rows else "—", "note": None}],
        "charts": [{"type": "bar", "title": "Due by class", "unit": "inr", "points": [{"label": r["class"], "value": r["due"]} for r in rows[:12]]}],
        "columns": _cols(("class", "Class / Section", False), ("owing", "Students owing", True), ("billed", "Billed (₹)", True),
                         ("paid", "Paid (₹)", True), ("due", "Due (₹)", True), ("rate", "Collected %", True)),
        "rows": rows, "live": True,
    }


def _by_period(d: dict, width: int, label: str, title: str) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0.0])
    for r in d["receipts"]:
        e = by[str(r.get("created_at"))[:width]]
        e[0] += 1; e[1] += _m(r.get("amount"))
    rows = [{"period": k, "receipts": v[0], "amount": round(v[1], 2)} for k, v in sorted(by.items())]
    total = sum(r["amount"] for r in rows)
    return {
        "summary": [{"label": "Collected", "value": _inr(total), "note": None},
                    {"label": "Receipts", "value": sum(r["receipts"] for r in rows), "note": None},
                    {"label": f"Best {label.lower()}", "value": max(rows, key=lambda r: r["amount"])["period"] if rows else "—", "note": None}],
        "charts": [{"type": "bar", "title": title, "unit": "inr", "points": [{"label": r["period"], "value": r["amount"]} for r in rows[-31:]]}],
        "columns": _cols(("period", label, False), ("receipts", "Receipts", True), ("amount", "Collected (₹)", True)),
        "rows": rows, "live": True,
    }


def payment_mode(d: dict) -> dict:
    by: dict[str, list] = defaultdict(lambda: [0, 0.0])
    for r in d["receipts"]:
        e = by[str(r.get("method") or "other").title()]
        e[0] += 1; e[1] += _m(r.get("amount"))
    total = sum(v[1] for v in by.values())
    rows = sorted([{"mode": k, "receipts": v[0], "amount": round(v[1], 2), "share": f"{round(100 * v[1] / total, 1) if total else 0}%"}
                   for k, v in by.items()], key=lambda r: -r["amount"])
    return {
        "summary": [{"label": "Collected", "value": _inr(total), "note": None},
                    {"label": "Receipts", "value": sum(r["receipts"] for r in rows), "note": None},
                    {"label": "Most used", "value": rows[0]["mode"] if rows else "—", "note": None}],
        # The ring's total and each mode's amount and receipts: "Online ·
        # ₹3,088 · 2 receipts · 100%" (Principal BUG-035).
        "charts": [{"type": "donut", "title": "By payment mode", "unit": "inr", "countNoun": "receipt",
                    "segments": [{"label": r["mode"], "value": r["amount"], "count": r["receipts"]} for r in rows]}],
        "columns": _cols(("mode", "Payment mode", False), ("receipts", "Receipts", True), ("amount", "Amount (₹)", True), ("share", "Share", True)),
        "rows": rows, "live": True,
    }


def discount_waiver(d: dict) -> dict:
    rows = [{"student": i.get("student_name") or "—", "class": d["where"](i.get("student_id"))[2], "fee": i.get("title") or "—",
             "billed": _m(i.get("subtotal") or i.get("amount")), "discount": _m(i.get("discount"))}
            for i in d["invoices"] if _m(i.get("discount")) > 0]
    rows.sort(key=lambda r: -r["discount"])
    return {
        "summary": [{"label": "Invoices discounted", "value": len(rows), "note": None},
                    {"label": "Total discount", "value": _inr(sum(r["discount"] for r in rows)), "note": None}],
        "charts": [],
        "columns": _cols(("student", "Student", False), ("class", "Class / Section", False), ("fee", "Fee", False),
                         ("billed", "Before discount (₹)", True), ("discount", "Discount (₹)", True)),
        "rows": rows, "live": True,
    }


def refund(d: dict) -> dict:
    rows = [{"no": r.get("refund_no") or "—", "student": r.get("student_name") or "—", "amount": _m(r.get("amount")),
             "reason": r.get("reason") or "", "method": r.get("method") or "", "status": r.get("status") or "",
             "paid_on": str(r.get("paid_on") or "")[:10]} for r in d["refunds"]]
    paid = sum(r["amount"] for r in rows if r["status"] == "paid")
    return {
        "summary": [{"label": "Refunds", "value": len(rows), "note": None},
                    {"label": "Refunded", "value": _inr(paid), "note": "paid out"},
                    {"label": "Waiting", "value": sum(1 for r in rows if r["status"] in ("requested", "approved")), "note": None}],
        "charts": [],
        "columns": _cols(("no", "Refund No", False), ("student", "Student", False), ("amount", "Amount (₹)", True),
                         ("reason", "Reason", False), ("method", "Method", False), ("status", "Status", False), ("paid_on", "Paid on", False)),
        "rows": rows, "live": True,
    }


BUILDERS = {
    "fees.collection_summary": collection_summary,
    "fees.student_due": student_due,
    "fees.class_due": class_due,
    "fees.daily_collection": lambda d: _by_period(d, 10, "Date", "Collection by day"),
    "fees.monthly_collection": lambda d: _by_period(d, 7, "Month", "Collection by month"),
    "fees.payment_mode": payment_mode,
    "fees.discount_waiver": discount_waiver,
    "fees.refund": refund,
}
