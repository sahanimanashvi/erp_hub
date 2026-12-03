"""The school's books outside fees and payroll, April 2024 to today.

* **Finance screens** (module_records): four accounts - Cash (the ledger's Cash
  in Hand), the HDFC current account the office pays from, an SBI savings
  account the reserve sits in, and petty cash - with their opening balances on
  1 April 2024; income and expense heads; every month's bills (BESCOM, BWSSB,
  the housekeeping and security contracts, diesel for the generator, internet,
  repairs, printing, events) as numbered expense vouchers; other income (canteen
  licence, hall hire, donations, interest, scrap, summer camp, the store's sales);
  and the contra entries a real office makes - cash taken to the bank every week,
  petty cash topped up, the reserve drawn on when the current account runs low.
  The weekly deposits are worked out from the cash the fee counter actually took
  (payments, admission receipts), so the cash book never goes negative.
* **Procurement and the store** (s60_stock): supplier payments for completed
  purchase orders, and the store's purchases and sales, become vouchers too.
* **Capex** plan per financial year, completed items paid by voucher.
* **Budgets** per financial year, made against the ledger chart after the ledger
  has been brought up to date (sync_ledger), from the actuals the way an
  accountant drafts next year's: last year's month by month plus an increase.

``sync_ledger`` runs erp-service's own ledger sync (ledger.py:_sync) from a script,
under the application role so row-level security scopes its unscoped queries to
this school (as the superuser it would read every school's payments).
"""
from __future__ import annotations

import asyncio
import os
import sys
from datetime import date, timedelta
from pathlib import Path

import school_calendar as cal
import s60_stock
from ctx import Ctx, months

START = date(2024, 4, 1)
CASH, HDFC, SBI, PETTY = "Cash", "HDFC Bank - Current A/c", "SBI - Savings A/c", "Petty Cash"
ACCOUNTS = [(CASH, "Cash", 48500), (HDFC, "Bank", 1865000), (SBI, "Bank", 4250000), (PETTY, "Cash", 10000)]
CASH_FLOAT = 25000          # kept in the cash box after a deposit
HDFC_FLOOR = 300000         # below this the reserve tops the current account up
PETTY_TOP = 15000

EXPENSE_HEADS = [
    ("Electricity (BESCOM)", "EXP-01"), ("Water Supply", "EXP-02"), ("Diesel - DG Set", "EXP-03"),
    ("Housekeeping Contract", "EXP-04"), ("Security Contract", "EXP-05"), ("Building Maintenance", "EXP-06"),
    ("Office Stationery", "EXP-07"), ("Examination Printing", "EXP-08"), ("Internet & Telephone", "EXP-09"),
    ("Events & Functions", "EXP-10"), ("Laboratory Consumables", "EXP-11"), ("Housekeeping Supplies", "EXP-12"),
    ("Sports Equipment", "EXP-13"), ("IT Consumables", "EXP-14"), ("Medical Supplies", "EXP-15"),
    ("Library Books", "EXP-16"), ("Software Subscriptions", "EXP-17"), ("Garden Upkeep", "EXP-18"),
    ("Bank Charges", "EXP-19"), ("Staff Welfare", "EXP-20"), ("Postage & Courier", "EXP-21"),
    ("Refreshments", "EXP-22"), ("Student Store Purchases", "EXP-23"), ("Capital Expenditure", "EXP-24"),
]
INCOME_HEADS = [
    ("Canteen Licence Fee", "INC-01"), ("Hall & Ground Hire", "INC-02"), ("Donations", "INC-03"),
    ("Interest on Savings", "INC-04"), ("Scrap Sale", "INC-05"), ("Summer Camp Fees", "INC-06"),
    ("Student Store Sales", "INC-07"),
]
STOCK_HEAD = {"Stationery": "Office Stationery", "Housekeeping": "Housekeeping Supplies",
              "Laboratory": "Laboratory Consumables", "Sports": "Sports Equipment", "IT & Electrical": "IT Consumables",
              "Medical": "Medical Supplies"}
GROWTH = {2024: 1.0, 2025: 1.07, 2026: 1.14}

# Electricity by month: AC and fans in March-April, a near-empty campus in May.
POWER = {4: 1.15, 5: 0.45, 6: 0.95, 7: 0.9, 8: 0.9, 9: 0.95, 10: 0.9, 11: 0.92, 12: 0.85, 1: 0.88, 2: 1.0, 3: 1.18}
REPAIRS = [
    ("Plumbing - washroom flush valves replaced, Block B", "Manjunath Plumbing Works", 4200, 9500),
    ("Electrical - MCB and wiring repair, computer lab", "Sri Ganesh Electricals", 3800, 12500),
    ("AC servicing - 12 split units", "CoolAir Services", 9600, 14400),
    ("RO plant servicing and filter change", "AquaPure Systems", 6500, 8900),
    ("Carpentry - desks and benches repaired", "Shree Wood Works", 8500, 22000),
    ("Painting touch-up - corridors", "Colour Craft Painters", 12000, 28000),
    ("Lift AMC - quarterly", "Elevate Lifts Pvt Ltd", 11800, 11800),
    ("Pest control - quarterly", "SafeHome Pest Control", 7500, 7500),
    ("Generator servicing", "Powerline Gensets", 6200, 9800),
    ("Fire extinguisher refilling", "Fire Safe Engineers", 8400, 8400),
]
PETTY_SPEND = [
    ("Tea and snacks for the PTM", "Refreshments", 800, 2400), ("Courier - board documents to CBSE regional office",
                                                                 "Postage & Courier", 250, 900),
    ("Refreshments for visiting inspectors", "Refreshments", 600, 1800), ("Minor repairs - door handles",
                                                                          "Building Maintenance", 300, 1500),
    ("Speed post - TC and documents", "Postage & Courier", 120, 450), ("First-aid top-up from the pharmacy",
                                                                       "Medical Supplies", 300, 1200),
]


# ── the ledger sync, callable from a script ──────────────────────────────────
def sync_ledger(ctx_or_url, school_id=None, role: str | None = None) -> dict:
    """Run erp-service's ledger sync (ledger.py:_sync) for Green Valley.

    ``ctx_or_url``: a Ctx (its work is committed first, and DATABASE_URL names the
    database) or a postgres URL plus ``school_id``. The sync's queries read
    payments, payslips and Finance records with no school filter; they rely on
    row-level security. So it runs as the application role (SEED_APP_ROLE,
    default skolar_app) with app.current_school_id set - as the superuser it
    would post every school's payments into this school's books.
    """
    if isinstance(ctx_or_url, Ctx):
        ctx_or_url.cur.connection.commit()
        url, school_id = os.environ["DATABASE_URL"], ctx_or_url.school
    else:
        url = ctx_or_url
    url = url.replace("postgresql+psycopg://", "postgresql://").replace("postgresql+asyncpg://", "postgresql://")
    url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
    role = role or os.environ.get("SEED_APP_ROLE", "skolar_app")
    erp = Path(__file__).resolve().parents[3] / "backend" / "erp-service"
    if str(erp) not in sys.path:
        sys.path.insert(0, str(erp))
    os.environ.setdefault("JWT_SECRET_KEY", "seed-import-only-not-used-for-anything")
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
    from sqlalchemy.pool import NullPool

    from app.api.routes import ledger  # noqa: E402 - erp-service, on the path above

    async def go() -> dict:
        engine = create_async_engine(url, poolclass=NullPool)
        try:
            async with AsyncSession(engine) as db:
                async with db.begin():
                    await db.execute(text(f'SET LOCAL ROLE "{role}"'))
                    await db.execute(text("SELECT set_config('app.current_school_id', :s, true)"), {"s": str(school_id)})
                    await db.execute(text("SELECT set_config('app.bypass_rls', 'off', true)"))
                    bypass = (await db.execute(text(
                        "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user"))).scalar()
                    if bypass:
                        raise SystemExit(f"{role} bypasses row-level security: the ledger sync would read every school")
                    seen = (await db.execute(text("SELECT count(DISTINCT school_id) FROM payments"))).scalar()
                    if seen and seen > 1:
                        raise SystemExit("row-level security is not scoping the ledger sync to one school")
                    return await ledger._sync(db, str(school_id))
        finally:
            await engine.dispose()

    return asyncio.run(go())


# ── the step ─────────────────────────────────────────────────────────────────
def run(ctx: Ctx) -> None:
    made = ctx.at(date(2024, 3, 28), 11)
    for name, typ, bal in ACCOUNTS:
        ctx.record("fin-account", {"name": name}, {"type": typ, "balance": bal, "startDate": START.isoformat(),
                                                   "enabled": True}, created=made)
    for kind, heads in (("Expense", EXPENSE_HEADS), ("Income", INCOME_HEADS)):
        for name, code in heads:
            ctx.record("fin-head", {"name": name, "type": kind}, {"code": code, "enabled": True,
                                                                  "createDate": made.date().isoformat()}, created=made)
    own = s60_stock.Owned(ctx)
    stock = s60_stock.run(ctx, own)
    capex = _capex(ctx)
    events = _expenses(ctx, stock, capex) + _income(ctx, stock)
    events.sort(key=lambda e: (e["date"], e["kind"], e["head"], e["for"]))
    transfers = _transfers(ctx, events)
    _write(ctx, own, events, transfers)
    own.sweep()
    counts = sync_ledger(ctx)
    ctx.count("ledger posted", counts.get("posted", 0) + counts.get("updated", 0))
    _budgets(ctx)


def _bill_day(d: date) -> date:
    """A day the accounts office works (Mon-Sat, not a closure), on or after d."""
    for _ in range(20):
        if d.weekday() < 6 and d not in cal.ALL_CLOSED:
            return d
        d += timedelta(days=1)
    return d


def _ev(kind: str, d: date, head: str, who: str, amount: float, account: str, remarks: str = "") -> dict:
    return {"kind": kind, "date": d, "head": head, "for": who, "amount": round(float(amount)), "account": account,
            "remarks": remarks}


def _expenses(ctx: Ctx, stock: dict, capex: list[dict]) -> list[dict]:
    out: list[dict] = []
    for m in months(START, ctx.today):
        r = ctx.rng(f"fin:exp:{m:%Y-%m}")
        g = GROWTH[m.year if m.month >= 4 else m.year - 1]
        prev = date(m.year - (m.month == 1), (m.month - 2) % 12 + 1, 1)     # the month a bill is for
        label = f"{prev:%B %Y}"
        def add(day: int, head, who, amount, account=HDFC, remarks=""):  # noqa: E306
            d = _bill_day(date(m.year, m.month, day))
            if d <= ctx.today and amount > 0:
                out.append(_ev("expense", d, head, who, amount, account, remarks))
        if prev >= START:
            add(r.randint(6, 10), "Electricity (BESCOM)", f"BESCOM - {label} (RR No. WFD-48213)",
                round(128000 * g * POWER[prev.month] * r.uniform(0.93, 1.07), -1), remarks="NEFT")
            add(r.randint(8, 12), "Water Supply", f"BWSSB - {label}", round(15500 * g * r.uniform(0.9, 1.1), -1))
            add(5, "Housekeeping Contract", f"Sparkle Facility Services - {label} (14 staff)",
                {2024: 138000, 2025: 148000, 2026: 158000}[prev.year if prev.month >= 4 else prev.year - 1],
                remarks="Invoice against monthly contract")
            add(5, "Security Contract", f"Garuda Security Services - {label} (6 guards, 24x7)",
                {2024: 114000, 2025: 122000, 2026: 131000}[prev.year if prev.month >= 4 else prev.year - 1])
            add(r.randint(3, 7), "Internet & Telephone", f"ACT Fibernet 300 Mbps - {label}", 14160)
            add(r.randint(3, 7), "Internet & Telephone", f"Airtel landline and PRI - {label}", 2360)
            if prev.month != 5:
                add(r.randint(10, 15), "Garden Upkeep", f"Green Thumb Landscapers - {label}", 12000 if g < 1.1 else 13500)
        if m.month in (3, 4, 5):
            add(r.randint(14, 22), "Water Supply", f"Sri Sai Water Suppliers - {r.randint(6, 14)} tanker loads",
                round(r.uniform(9000, 24000), -2), account=CASH)
        add(r.randint(12, 20), "Diesel - DG Set", f"Indian Oil, Hoodi - {r.choice([180, 220, 250, 300])} L HSD",
            round((r.uniform(14000, 22000) if m.month not in (6, 7, 8) else r.uniform(24000, 33000)) * g, -1))
        for desc, vendor, lo, hi in r.sample(REPAIRS, r.choice([1, 2, 2, 3])):
            if "quarterly" in desc and m.month not in (6, 9, 12, 3):
                continue
            add(r.randint(10, 26), "Building Maintenance", f"{vendor} - {desc}", round(r.uniform(lo, hi) * g, -2))
        if m.month == 5 and m.year in (2025, 2026):
            add(28, "Building Maintenance", "Colour Craft Painters - classrooms repainted in the summer vacation",
                round(r.uniform(165000, 210000), -3))
        if m.month in (9, 3, 12):
            what = {9: "Half Yearly", 3: "Annual", 12: "Pre-board"}[m.month]
            add(r.randint(4, 9), "Examination Printing", f"Sri Lakshmi Offset Printers - {what} question papers",
                round({9: 52000, 3: 61000, 12: 18000}[m.month] * g * r.uniform(0.9, 1.1), -2))
        if m.month == 6:
            add(r.randint(16, 24), "Library Books", "Vidya Book Distributors - new titles and reference books",
                round(r.uniform(38000, 62000), -2))
            add(r.randint(6, 12), "Software Subscriptions", "Annual antivirus licences - 60 computers",
                round(41000 * g, -2))
            add(r.randint(20, 27), "Office Stationery", "Sri Venkateshwara Stationers - report card stock and certificates",
                round(r.uniform(14000, 19000), -2))
        if m.month == 11:
            add(r.randint(3, 8), "Staff Welfare", "Diwali sweets for all staff - Anand Sweets", round(26000 * g, -2))
        if m.month in (3, 6, 9, 12):
            add(28, "Bank Charges", "HDFC Bank - quarterly account charges and NEFT fees", round(r.uniform(590, 1180), -1))
        # Small spends from petty cash.
        for _ in range(r.randint(3, 6)):
            desc, head, lo, hi = r.choice(PETTY_SPEND)
            add(r.randint(2, 27), head, desc, round(r.uniform(lo, hi), -1), account=PETTY, remarks="Petty cash voucher")
    # School functions: the vendors' bills a few days after.
    cost = {"Annual Day": (210000, "Rhythm Events - stage, sound, lights and costumes"),
            "Annual Sports Day": (78000, "Kreeda Sports Mart - medals, trophies and ground marking"),
            "Science Exhibition": (32000, "Exhibition stalls, charts and models"),
            "Independence Day": (16000, "Flags, sweets and decoration"),
            "Teachers' Day": (24000, "Gifts and lunch for staff"), "Children's Day": (28000, "Fun fair stalls and prizes"),
            "Investiture": (12000, "Badges and sashes for the student council"),
            "Farewell": (38000, "Farewell for Class 12 - venue decoration and dinner")}
    for session, items in cal.FUNCTIONS.items():
        for name, d, _desc in items:
            key = next((k for k in cost if k.lower() in name.lower()), None)
            if key is None or d > ctx.today:
                continue
            r = ctx.rng(f"fin:event:{name}:{d}")
            amount, who = cost[key]
            pay = _bill_day(d + timedelta(days=r.randint(3, 10)))
            if pay <= ctx.today:
                out.append(_ev("expense", pay, "Events & Functions", f"{who} ({name}, {d:%d %b %Y})",
                               round(amount * GROWTH.get(d.year if d.month >= 4 else d.year - 1, 1.14)
                                     * r.uniform(0.9, 1.1), -2), HDFC))
    # Goods bought.
    for p in stock["po_payments"]:
        if p["date"] <= ctx.today:
            out.append(_ev("expense", p["date"], STOCK_HEAD[p["parent"]], f"{p['vendor']} - {p['ref']}", p["amount"], HDFC,
                           "Against purchase order, goods received"))
    for p in stock["store_purchases"]:
        if p["date"] <= ctx.today:
            out.append(_ev("expense", p["date"], "Student Store Purchases", f"{p['vendor']} - bill {p['bill']}",
                           p["amount"], HDFC, p["what"]))
    for c in capex:
        if c.get("paid_on") and c["paid_on"] <= ctx.today:
            out.append(_ev("expense", c["paid_on"], "Capital Expenditure", f"{c['vendor']} - {c['title']}",
                           c["actual_cost"], SBI if c["funding"] == "fee_reserve" else HDFC, "Capex plan item, completed"))
    return out


def _income(ctx: Ctx, stock: dict) -> list[dict]:
    out: list[dict] = []
    sbi_bal = ACCOUNTS[2][2]
    for m in months(START, ctx.today):
        r = ctx.rng(f"fin:inc:{m:%Y-%m}")
        fy = m.year if m.month >= 4 else m.year - 1
        def add(day, head, who, amount, account=HDFC, remarks=""):  # noqa: E306
            d = _bill_day(date(m.year, m.month, min(day, 28)))
            if d <= ctx.today and amount > 0:
                out.append(_ev("income", d, head, who, amount, account, remarks))
        if m.month != 5:
            add(5, "Canteen Licence Fee", f"Annapoorna Caterers - {m:%B %Y}", {2024: 35000, 2025: 38000, 2026: 42000}[fy])
        if r.random() < 0.3:
            who = r.choice(["Whitefield Residents' Welfare Association - auditorium, Sunday",
                            "Prestige Shantiniketan Cricket Club - ground, weekend",
                            "Bengaluru Chess Academy - classrooms for a Sunday tournament",
                            "Karnataka State Yoga Federation - hall for a workshop"])
            add(r.randint(8, 26), "Hall & Ground Hire", who, round(r.uniform(12000, 38000), -3))
        if m.month in (6, 9, 12, 3):
            add(28, "Interest on Savings", "SBI - quarterly interest credit", round(sbi_bal * 0.027 / 4, 0), SBI)
        if m.month == 6:
            add(r.randint(18, 26), "Scrap Sale", "Old newspapers, answer scripts and cartons (scrap dealer)",
                round(r.uniform(6500, 13500), -2), CASH)
        if m.month == 5 and m.year >= 2025:
            kids = r.randint(52, 74)
            add(30, "Summer Camp Fees", f"Summer camp {m.year} - {kids} children x Rs 3,500", kids * 3500, CASH)
        if (m.year, m.month) in ((2024, 11), (2025, 8), (2026, 7)):
            add(r.randint(10, 20), "Donations", {
                2024: "Parent-Teacher Association - water coolers for the junior block",
                2025: "Alumni batch of 2015 - library books fund",
                2026: "Rotary Club of Whitefield - first-aid room equipment"}[m.year], {2024: 48000, 2025: 75000, 2026: 60000}[m.year])
    for m, amount in sorted(stock["store_sales"].items()):
        last = min(date(m.year + (m.month == 12), m.month % 12 + 1, 1) - timedelta(days=1), ctx.today)
        out.append(_ev("income", last, "Student Store Sales", f"Student store - {m:%B %Y}", amount, CASH,
                       "Store orders paid that month"))
    return out


def _cash_in(ctx: Ctx) -> dict[date, float]:
    """Cash the counters took each day: fee receipts and admission receipts in cash, less cash refunds."""
    flow: dict[date, float] = {}
    for d, amt in ctx.all("""SELECT paid_on, sum(amount) FROM payments WHERE school_id=%s AND status='success'
                               AND method='cash' AND paid_on IS NOT NULL GROUP BY 1""", (ctx.school,)):
        flow[d] = flow.get(d, 0) + float(amt)
    for d, amt in ctx.all("""SELECT paid_on, sum(amount) FROM admission_payments WHERE school_id=%s
                               AND status <> 'cancelled' AND lower(method)='cash' GROUP BY 1""", (ctx.school,)):
        flow[d] = flow.get(d, 0) + float(amt)
    for d, amt in ctx.all("""SELECT paid_on, sum(amount) FROM fee_refunds WHERE school_id=%s AND status='paid'
                               AND method='cash' AND paid_on IS NOT NULL GROUP BY 1""", (ctx.school,)):
        flow[d] = flow.get(d, 0) - float(amt)
    return flow


def _transfers(ctx: Ctx, events: list[dict]) -> list[dict]:
    """Walk the days: bank the cash every Monday, top up petty cash, draw on the reserve."""
    bal = {name: float(b) for name, _t, b in ACCOUNTS}
    cash_in = _cash_in(ctx)
    by_day: dict[date, list[dict]] = {}
    for e in events:
        by_day.setdefault(e["date"], []).append(e)
    out: list[dict] = []
    d = min([START, *cash_in])          # fees paid in March 2024, before the books' first year
    while d <= ctx.today:
        bal[CASH] += cash_in.get(d, 0)
        for e in by_day.get(d, []):
            bal[e["account"]] += e["amount"] if e["kind"] == "income" else -e["amount"]
        office = d.weekday() < 6 and d not in cal.ALL_CLOSED
        if office and (d.weekday() == 0 or bal[CASH] > 400000) and bal[CASH] > CASH_FLOAT + 10000:
            amt = round((bal[CASH] - CASH_FLOAT) / 100) * 100
            out.append({"date": d, "from": CASH, "to": HDFC, "amount": amt,
                        "remarks": f"Cash deposited at HDFC Whitefield, challan {d:%y%m%d}"})
            bal[CASH] -= amt
            bal[HDFC] += amt
        if office and bal[PETTY] < 3500:
            amt = round((PETTY_TOP - bal[PETTY]) / 100) * 100
            out.append({"date": d, "from": HDFC, "to": PETTY, "amount": amt, "remarks": "Petty cash replenished"})
            bal[PETTY] += amt
            bal[HDFC] -= amt
        if office and bal[HDFC] < HDFC_FLOOR and bal[SBI] > 500000:
            amt = 500000 if bal[SBI] > 1000000 else round((bal[SBI] - 200000) / 1000) * 1000
            out.append({"date": d, "from": SBI, "to": HDFC, "amount": amt, "remarks": "Funds moved from the reserve"})
            bal[SBI] -= amt
            bal[HDFC] += amt
        if office and d.day >= 25 and bal[HDFC] > 2500000:
            amt = round((bal[HDFC] - 1500000) / 100000) * 100000
            out.append({"date": d, "from": HDFC, "to": SBI, "amount": amt, "remarks": "Surplus moved to the reserve"})
            bal[HDFC] -= amt
            bal[SBI] += amt
        d += timedelta(days=1)
    ctx.count("closing cash", int(bal[CASH]))
    ctx.count("closing HDFC", int(bal[HDFC]))
    ctx.count("closing SBI", int(bal[SBI]))
    return out


def _write(ctx: Ctx, own, events: list[dict], transfers: list[dict]) -> None:
    voucher = 1000
    for e in events:
        r = ctx.rng(f"fin:t:{e['date']}:{e['for']}")
        created = ctx.at(e["date"], r.randint(10, 16), r.randint(0, 59))
        if e["kind"] == "expense":
            voucher += 1
            own.put("fin-expense", f"EXP|{e['date']}|{e['head']}|{e['for']}", {
                "voucherNo": voucher, "head": e["head"], "for": e["for"], "account": e["account"], "amount": e["amount"],
                "date": e["date"].isoformat(), "remarks": e["remarks"]}, created=created)
            ctx.count("expense vouchers")
        else:
            own.put("fin-income", f"INC|{e['date']}|{e['head']}|{e['for']}", {
                "date": e["date"].isoformat(), "head": e["head"], "from": e["for"], "account": e["account"], "amount": e["amount"], "remarks": e["remarks"]}, created=created)
            ctx.count("income entries")
    for t in transfers:
        own.put("fin-transfer", f"TRF|{t['date']}|{t['from']}|{t['to']}", {
            "valueDate": t["date"].isoformat(), "from": t["from"], "to": t["to"], "amount": t["amount"], "createDate": t["date"].isoformat(), "remarks": t["remarks"]},
            created=ctx.at(t["date"], 15, 30))
        ctx.count("transfers")


# ── capex ────────────────────────────────────────────────────────────────────
CAPEX = [  # fy, title, category, dept, priority, est, month, funding, status, vendor, actual, done, justification, note
    (2024, "Smart boards for Classes 6 to 10 (15 rooms)", "it", "Academics", "high", 975000, 6, "fee_reserve", "completed",
     "EduTech Displays", 948000, date(2024, 6, 20), "Chalkboards in the middle and secondary wing are past repair.", ""),
    (2024, "RO water purification plant, 1000 L/hour", "equipment", "Administration", "high", 385000, 7, "own_funds",
     "completed", "AquaPure Systems", 392500, date(2024, 7, 26), "The old plant fails the water test.", ""),
    (2024, "Fume hood for the chemistry lab", "lab", "Science", "medium", 240000, 10, "own_funds", "completed",
     "Labtech Scientific Traders", 231000, date(2024, 10, 18), "Needed for the Class 11-12 practicals.", ""),
    (2024, "Rooftop solar plant (50 kW)", "building", "Administration", "medium", 2600000, 1, "loan", "deferred",
     None, None, None, "Would cut the BESCOM bill by about a third.", "Deferred: wait for the subsidy scheme."),
    (2025, "Computer lab upgrade - 30 desktops", "it", "Computer Science", "high", 1440000, 5, "fee_reserve", "completed",
     "Whitefield Electricals & Computers", 1398000, date(2025, 5, 23), "The lab PCs are eight years old.", ""),
    (2025, "CCTV expansion - 32 cameras and NVR", "equipment", "Administration", "high", 520000, 8, "own_funds",
     "completed", "SecureEye Systems", 538400, date(2025, 8, 29), "Cover the new block and the play area.", ""),
    (2025, "Library furniture and reading corner", "furniture", "Library", "low", 280000, 11, "donation", "completed",
     "Shree Wood Works", 264000, date(2025, 11, 21), "Alumni fund and our share.", ""),
    (2025, "Basketball court resurfacing", "sports", "Physical Education", "medium", 410000, 12, "own_funds", "rejected",
     None, None, None, "The court surface is cracked.", "Rejected this year: repair the cracks instead."),
    (2026, "Auditorium sound system", "equipment", "Cultural", "medium", 460000, 8, "own_funds", "completed",
     "Rhythm Pro Audio", 447500, date(2026, 8, 7), "Hired equipment costs Rs 60,000 a year.", ""),
    (2026, "Rooftop solar plant (50 kW)", "building", "Administration", "high", 2450000, 1, "loan", "ordered",
     "SunGrid Energy Solutions", None, None, "Carried from 2024-25: the PM Surya Ghar subsidy now applies.", "Approved."),
    (2026, "New school bus (40 seats)", "vehicle", "Transport", "high", 2850000, 2, "loan", "approved",
     None, None, None, "Route 3 is over capacity.", "Approved; order after the loan sanction."),
    (2026, "Robotics and AI lab", "lab", "Computer Science", "medium", 1200000, 6, "grant", "proposed",
     None, None, None, "For the Atal Tinkering Lab grant application.", ""),
    (2026, "Additional classroom block (4 rooms)", "building", "Administration", "low", 6500000, 3, "loan", "deferred",
     None, None, None, "Admissions for Class 1 are over capacity.", "Deferred to 2027-28."),
]


def _capex(ctx: Ctx) -> list[dict]:
    out = []
    for (fy, title, cat, dept, prio, est, month, funding, status, vendor, actual, done, why, note) in CAPEX:
        fy_start = date(fy, 4, 1)
        planned = date(fy + (month < 4), month, 1)
        proposed = date(fy, 3, 10) if fy > 2024 else date(2024, 3, 25)
        decided = None if status == "proposed" else ctx.at(proposed + timedelta(days=14), 12)
        if status == "proposed":
            proposed = ctx.today - timedelta(days=20)
        ctx.upsert_by("capex_items", {"school_id": ctx.school, "fy_start": fy_start, "title": title}, {
            "category": cat, "department": dept, "priority": prio, "est_cost": est, "planned_month": planned,
            "funding": funding, "justification": why, "vendor": vendor, "status": status,
            "decision_note": note or None, "decided_by": ctx.principal if decided else None, "decided_at": decided,
            "actual_cost": actual, "completed_on": done, "created_by": ctx.principal,
            "created_at": ctx.at(proposed, 11)})
        out.append({"title": title, "vendor": vendor, "actual_cost": actual, "funding": funding,
                    "paid_on": _bill_day(done + timedelta(days=7)) if done else None})
    ctx.count("capex items", len(CAPEX))
    return out


# ── budgets, from the ledger ─────────────────────────────────────────────────
def _budgets(ctx: Ctx) -> None:
    cur = ctx.cur
    actual: dict[tuple, list[float]] = {}
    for acc, typ, fy, mi, amt in ctx.all("""
            SELECT l.account_id, a.acc_type,
                   extract(year FROM e.entry_date - interval '3 months')::int AS fy,
                   ((extract(month FROM e.entry_date)::int + 8) %% 12) AS mi,
                   sum(CASE WHEN a.acc_type='income' THEN l.credit - l.debit ELSE l.debit - l.credit END)
              FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN ledger_accounts a ON a.id=l.account_id
             WHERE l.school_id=%s AND a.acc_type IN ('income','expense') AND NOT e.reversed
             GROUP BY 1,2,3,4""", (ctx.school,)):
        actual.setdefault((acc, fy), [0.0] * 12)[mi] += float(amt)
    accounts = {acc for acc, _fy in actual}
    for fy in (2024, 2025, 2026):
        fy_start = date(fy, 4, 1)
        approved = ctx.at(date(fy, 3, 24) if fy > 2024 else date(2024, 3, 28), 16)
        bid = ctx.one("""
            INSERT INTO budgets (school_id, fy_start, status, notes, approved_by, approved_at, created_by, created_at)
            VALUES (%s,%s,'approved',%s,%s,%s,%s,%s)
            ON CONFLICT (school_id, fy_start) DO UPDATE SET status='approved', notes=EXCLUDED.notes,
              approved_at=EXCLUDED.approved_at, created_at=EXCLUDED.created_at
            RETURNING id""", (ctx.school, fy_start, f"Budget {fy}-{str(fy + 1)[2:]}, approved by the management committee",
                              ctx.principal, approved, ctx.principal, approved - timedelta(days=12)))
        rows = []
        for acc in sorted(accounts, key=str):
            r = ctx.rng(f"fin:budget:{fy}:{acc}")
            base = actual.get((acc, fy - 1)) if fy > START.year else None   # March 2024 is not a year
            if base and sum(base) > 0:
                plan = [x * 1.08 for x in base]
            else:
                this = actual.get((acc, fy))
                if not this or sum(this) <= 0:
                    continue
                # No year before to go by (the first year, or a new head): the plan was the office's estimate.
                elapsed = max(1, min(12, (ctx.today.year - fy) * 12 + ctx.today.month - 3)) if fy == ctx.current.y else 12
                avg = sum(this[:elapsed]) / elapsed
                plan = [(this[i] if i < elapsed else avg) * r.uniform(0.9, 1.1) for i in range(12)]
            plan = [float(max(0, round(x / 100) * 100)) for x in plan]
            if sum(plan) > 0:
                rows.append((ctx.school, bid, acc, plan, None, approved, approved))
        cur.execute("DELETE FROM budget_lines WHERE budget_id=%s AND account_id <> ALL(%s)",
                    (bid, [row[2] for row in rows]))
        cur.executemany("""
            INSERT INTO budget_lines (school_id, budget_id, account_id, months, note, created_at, updated_at)
            VALUES (%s,%s,%s,%s::numeric[],%s,%s,%s)
            ON CONFLICT (budget_id, account_id) DO UPDATE SET months=EXCLUDED.months, updated_at=EXCLUDED.updated_at""",
                        rows)
        ctx.count("budget lines", len(rows))
