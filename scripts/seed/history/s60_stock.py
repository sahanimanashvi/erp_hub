"""School inventory, purchase orders and the student store since April 2024.

The stock books work as records.py keeps them: on the shelf = the product's
opening + every IN - every OUT, per book, never below zero. So the history is
simulated month by month: what each department drew (an OUT), when a product
fell to its reorder level a purchase order went to that product's supplier, and
the goods that came in against it are Product Inventory In rows of mode PURCHASE
naming the order (records.py:_receive_purchase_order). A student store order
delivered is a store OUT of mode ORDER naming the order (_issue_store_order).

Returns the money side (supplier payments, store sales and store purchases) for
s60_finance to book as Finance vouchers, so procurement and the books agree.
"""
from __future__ import annotations

from datetime import date, timedelta

import school_calendar as cal
from ctx import Ctx, months

START = date(2024, 4, 1)

# Records with no natural key (movements, orders, vouchers) carry the seed's own
# key, data.seedRef, which no screen shows. A rerun matches on it, and one the
# story no longer has (an earlier run's) is removed; a row a person entered has
# none and is never touched.
OWNED = ("inv-stock-in", "inv-stock-out", "purchase-orders", "inv-store-stock-in", "inv-store-stock-out", "orders",
         "fin-expense", "fin-income", "fin-transfer")


class Owned:
    def __init__(self, ctx: Ctx):
        self.ctx, self.refs, self.seen = ctx, {m: [] for m in OWNED}, set()

    def put(self, module: str, ref: str, data: dict, created) -> object:
        n, base = 1, ref
        while ref in self.seen:          # the same bill twice on a day: the second is #2
            n += 1
            ref = f"{base}#{n}"
        self.seen.add(ref)
        self.refs[module].append(ref)
        return self.ctx.record(module, {"seedRef": ref}, data, created=created)

    def sweep(self) -> None:
        for module, refs in self.refs.items():
            self.ctx.cur.execute("""DELETE FROM module_records WHERE school_id=%s AND module=%s AND data ? 'seedRef'
                                       AND NOT (data->>'seedRef' = ANY(%s))""", (self.ctx.school, module, refs))

UNITS = [("Ream", "RM", "500 sheets"), ("Packet", "PKT", ""), ("Bottle", "BTL", ""), ("Can", "CAN", "5 litre can"),
         ("Roll", "RL", ""), ("Tube", "TB", "")]

# parent, category, description
CATEGORIES = [
    ("Stationery", "", "Office and classroom stationery"),
    ("Stationery", "Paper", "Copier paper, chart paper, registers"),
    ("Stationery", "Classroom Supplies", "Chalk, markers, dusters"),
    ("Stationery", "Examination", "Answer booklets and graph sheets"),
    ("Housekeeping", "", "Cleaning and washroom supplies"),
    ("Housekeeping", "Cleaning Supplies", ""),
    ("Laboratory", "", "Science laboratory consumables"),
    ("Laboratory", "Chemistry Lab", ""),
    ("Laboratory", "Biology Lab", ""),
    ("Sports", "", "Games and PE equipment"),
    ("Sports", "Sports Equipment", ""),
    ("IT & Electrical", "", "Computer lab and electrical spares"),
    ("IT & Electrical", "Electrical Spares", ""),
    ("IT & Electrical", "Computer Peripherals", ""),
    ("Medical", "", "Infirmary"),
    ("Medical", "First Aid", ""),
]

# name, gst (Karnataka GSTIN), contact, category (parent), email, address
SUPPLIERS = [
    ("Sri Venkateshwara Stationers", "29AKBPV4821K1Z6", "9845023118", "Stationery", "orders@svstationers.example.com",
     "No. 14, Chickpet Main Road, Bengaluru 560053"),
    ("CleanServe Hygiene Supplies", "29AAGFC3912M1Z2", "9886154420", "Housekeeping", "sales@cleanserve.example.com",
     "Plot 22, Peenya 2nd Stage, Bengaluru 560058"),
    ("Labtech Scientific Traders", "29AAJFL7710Q1ZA", "8041253376", "Laboratory", "labtech@example.com",
     "No. 8, Balepet, Bengaluru 560053"),
    ("Kreeda Sports Mart", "29BQEPK5531H1Z9", "9740118826", "Sports", "kreedasports@example.com",
     "No. 3, Brigade Road, Bengaluru 560001"),
    ("Whitefield Electricals & Computers", "29AADFW6624R1Z4", "9008712254", "IT & Electrical", "wec.sales@example.com",
     "No. 41, ITPL Main Road, Whitefield, Bengaluru 560066"),
    ("Medicare Pharma Distributors", "29AALFM2287N1ZS", "9902245517", "Medical", "medicare.blr@example.com",
     "No. 19, KR Puram Main Road, Bengaluru 560036"),
]
SUPPLIER_OF = {s[3]: s[0] for s in SUPPLIERS}

# name, code, category, parent, unit, brand, rate, mrp, opening, monthly use, reorder, order qty, tax %, who draws it
PRODUCTS = [
    ("A4 Copier Paper 75 GSM", "STN-001", "Paper", "Stationery", "Ream", "JK Copier", 245, 290, 120, 48, 60, 240, 12, "Office"),
    ("Chart Paper (Assorted)", "STN-002", "Paper", "Stationery", "Packet", "", 180, 220, 25, 8, 10, 40, 12, "Primary wing"),
    ("Long Register (200 pages)", "STN-003", "Paper", "Stationery", "Piece", "Navneet", 85, 110, 60, 14, 20, 80, 12, "Office"),
    ("Dustless Chalk (White)", "STN-010", "Classroom Supplies", "Stationery", "Box", "Camlin", 42, 55, 150, 34, 50, 200, 12, "Classrooms"),
    ("Whiteboard Marker (Blue)", "STN-011", "Classroom Supplies", "Stationery", "Box", "Camlin", 210, 260, 30, 9, 12, 40, 18, "Classrooms"),
    ("Board Duster", "STN-012", "Classroom Supplies", "Stationery", "Piece", "", 55, 70, 40, 6, 10, 40, 12, "Classrooms"),
    ("Answer Booklet (24 pages)", "EXM-001", "Examination", "Stationery", "Piece", "", 6, 8, 2500, 0, 3000, 9000, 12, "Examination cell"),
    ("Graph Sheet (A4)", "EXM-002", "Examination", "Stationery", "Packet", "", 95, 120, 30, 0, 30, 80, 12, "Examination cell"),
    ("Floor Cleaner (5 L)", "HK-001", "Cleaning Supplies", "Housekeeping", "Can", "Lizol", 520, 640, 24, 10, 12, 40, 18, "Housekeeping"),
    ("Hand Wash Liquid (5 L)", "HK-002", "Cleaning Supplies", "Housekeeping", "Can", "Dettol", 610, 760, 12, 6, 8, 24, 18, "Housekeeping"),
    ("Toilet Cleaner (1 L)", "HK-003", "Cleaning Supplies", "Housekeeping", "Bottle", "Harpic", 98, 120, 60, 30, 40, 120, 18, "Housekeeping"),
    ("Garbage Bags (Large, 30)", "HK-004", "Cleaning Supplies", "Housekeeping", "Packet", "", 160, 199, 30, 14, 20, 60, 18, "Housekeeping"),
    ("Tissue Roll (2 ply)", "HK-005", "Cleaning Supplies", "Housekeeping", "Roll", "", 28, 40, 200, 70, 100, 300, 18, "Housekeeping"),
    ("Hydrochloric Acid (500 ml)", "LAB-001", "Chemistry Lab", "Laboratory", "Bottle", "Merck", 185, 230, 12, 2, 4, 12, 18, "Chemistry lab"),
    ("Test Tubes (15 ml, 12)", "LAB-002", "Chemistry Lab", "Laboratory", "Packet", "Borosil", 240, 300, 20, 3, 6, 20, 18, "Chemistry lab"),
    ("Litmus Paper (Blue, 100)", "LAB-003", "Chemistry Lab", "Laboratory", "Packet", "", 60, 80, 15, 2, 4, 15, 18, "Chemistry lab"),
    ("Microscope Slides (50)", "LAB-010", "Biology Lab", "Laboratory", "Box", "Blue Star", 145, 180, 10, 1, 3, 10, 18, "Biology lab"),
    ("Football (Size 5)", "SPT-001", "Sports Equipment", "Sports", "Piece", "Nivia", 850, 1099, 10, 1, 4, 12, 12, "PE department"),
    ("Cricket Ball (Leather)", "SPT-002", "Sports Equipment", "Sports", "Piece", "SG", 450, 560, 18, 3, 6, 24, 12, "PE department"),
    ("Shuttlecock (Feather, 10)", "SPT-003", "Sports Equipment", "Sports", "Tube", "Yonex", 780, 950, 10, 3, 4, 15, 12, "PE department"),
    ("LED Tube Light (20 W)", "ELE-001", "Electrical Spares", "IT & Electrical", "Piece", "Philips", 210, 280, 30, 6, 10, 40, 18, "Maintenance"),
    ("Printer Toner Cartridge (88A)", "ICT-001", "Computer Peripherals", "IT & Electrical", "Piece", "HP", 2450, 3100, 6, 2, 3, 8, 18, "Office"),
    ("USB Keyboard", "ICT-002", "Computer Peripherals", "IT & Electrical", "Piece", "Logitech", 520, 695, 8, 1, 3, 8, 18, "Computer lab"),
    ("First Aid Refill Kit", "MED-001", "First Aid", "Medical", "Set", "", 650, 800, 6, 1, 2, 6, 12, "Infirmary"),
]

# Store: name, code, category, unit, price (to students), cost (to the store), opening, reorder, vendor
STORE = [
    ("School Diary", "SS-001", "Stationery", "Piece", 180, 115, 40, 30, "Sri Venkateshwara Stationers"),
    ("Notebook (Single Line, 172 pages)", "SS-002", "Stationery", "Piece", 55, 38, 300, 150, "Sri Venkateshwara Stationers"),
    ("Notebook (Four Line, 172 pages)", "SS-003", "Stationery", "Piece", 50, 34, 200, 100, "Sri Venkateshwara Stationers"),
    ("Geometry Box", "SS-004", "Stationery", "Piece", 160, 105, 40, 20, "Sri Venkateshwara Stationers"),
    ("Uniform Shirt (White)", "SU-001", "Uniform", "Piece", 450, 300, 80, 40, "Kanchan Uniforms"),
    ("Uniform Trousers (Grey)", "SU-002", "Uniform", "Piece", 550, 360, 50, 25, "Kanchan Uniforms"),
    ("Uniform Skirt (Grey)", "SU-003", "Uniform", "Piece", 520, 340, 40, 20, "Kanchan Uniforms"),
    ("PE T-shirt (House colour)", "SU-004", "Uniform", "Piece", 380, 240, 60, 30, "Kanchan Uniforms"),
    ("School Tie", "SU-005", "Uniform", "Piece", 120, 70, 60, 30, "Kanchan Uniforms"),
    ("School Belt", "SU-006", "Uniform", "Piece", 150, 90, 60, 30, "Kanchan Uniforms"),
    ("ID Card Holder & Lanyard", "SA-001", "Accessories", "Piece", 60, 30, 100, 40, "Kanchan Uniforms"),
    ("Water Bottle (750 ml)", "SA-002", "Accessories", "Piece", 280, 180, 30, 15, "Kanchan Uniforms"),
    ("Art & Craft Kit", "SS-005", "Stationery", "Set", 450, 300, 20, 10, "Sri Venkateshwara Stationers"),
]

# How busy a month is for the classroom shelves (May: summer vacation; March: exams).
CLASS_MONTH = {4: 0.7, 5: 0.15, 6: 1.15, 7: 1.0, 8: 1.0, 9: 0.9, 10: 0.75, 11: 1.0, 12: 0.85, 1: 1.0, 2: 1.0, 3: 0.8}
# Answer booklets go in the examination months.
EXAM_MONTH = {9: 1.0, 12: 0.45, 3: 1.0, 7: 0.25, 1: 0.3}
# Store sales by month (new session in April/June, winter uniform in November).
STORE_MONTH = {4: 1.0, 5: 0.25, 6: 0.8, 7: 0.3, 8: 0.15, 9: 0.12, 10: 0.12, 11: 0.25, 12: 0.1, 1: 0.12, 2: 0.08, 3: 0.4}


def _iso(ctx: Ctx, d: date, hh: int, mm: int) -> str:
    return ctx.at(d, hh, mm).isoformat()


def _day(d: date) -> date:
    """An office day (Mon-Sat, school not closed) on or after d."""
    for _ in range(20):
        if d.weekday() < 6 and d not in cal.ALL_CLOSED:
            return d
        d += timedelta(days=1)
    return d


def run(ctx: Ctx, own: Owned) -> dict:
    made = ctx.at(date(2024, 3, 27), 11)
    for name, code, desc in UNITS:
        ctx.record("inv-unit", {"name": name}, {"code": code, "description": desc, "status": "Active"}, created=made)
    for parent, name, desc in CATEGORIES:
        if not name:
            ctx.record("inv-category", {"name": parent}, {"parent": "", "description": desc, "enabled": True}, created=made)
        else:
            ctx.record("inv-category", {"name": name}, {"parent": parent, "description": desc, "enabled": True},
                       created=made)
    for name, gst, phone, cat, email, addr in SUPPLIERS + [
            ("Kanchan Uniforms", "29ABCPK8842L1Z3", "9844301276", "Uniform", "kanchanuniforms@example.com",
             "No. 6, Commercial Street, Bengaluru 560001")]:
        ctx.record("inv-supplier", {"name": name}, {"contact": phone, "category": cat, "email": email, "address": addr,
                                                    "gst": gst, "status": "Active"}, created=made)
    for name, rate, applies, target in (("GST", 18, "All Products", ""), ("GST", 12, "Product Category", "Stationery"),
                                        ("GST", 12, "Product Category", "Sports")):
        ctx.record("tax-rules", {"name": name, "rate": rate, "target": target},
                   {"appliesTo": applies, "taxType": "Exclusive", "status": "Active"}, created=made)
    for (name, code, cat, parent, unit, brand, rate, mrp, opening, *_rest) in PRODUCTS:
        ctx.record("inv-product", {"name": name}, {"code": code, "category": cat, "parentCategory": parent, "unit": unit,
                                                   "brand": brand, "rate": rate, "mrp": mrp, "opening": opening,
                                                   "enabled": True}, created=made)
    ctx.count("inventory products", len(PRODUCTS))
    money = {"po_payments": [], "store_sales": {}, "store_purchases": []}
    _school_book(ctx, own, money)
    _store(ctx, own, money)
    return money


# ── the school's own stock ───────────────────────────────────────────────────
def _school_book(ctx: Ctx, own: "Owned", money: dict) -> None:
    on_hand = {p[0]: p[8] for p in PRODUCTS}
    info = {p[0]: p for p in PRODUCTS}
    pending: list[dict] = []          # orders placed, goods not yet in
    po_seq = outs = 0

    def arrivals(until: date) -> None:
        for po in [po for po in pending if po["arrive"] <= until]:
            for ln in po["lines"]:
                on_hand[ln["product"]] += ln["received"]
            pending.remove(po)

    for m in months(START, ctx.today):
        r = ctx.rng(f"stock:{m:%Y-%m}")
        month_end = min(date(m.year + (m.month == 12), m.month % 12 + 1, 1) - timedelta(days=1), ctx.today)
        arrivals(m)
        # Reorder at the start of the month what will not last it.
        need: dict[str, list] = {}
        for p in PRODUCTS:
            name, use, reorder, qty = p[0], p[9], p[10], p[11]
            expected = use * CLASS_MONTH[m.month] + (reorder if p[2] == "Examination" and m.month in (8, 11, 2) else 0)
            coming = sum(ln["quantity"] for po in pending for ln in po["lines"] if ln["product"] == name)
            if on_hand[name] + coming - expected < reorder:
                need.setdefault(p[3], []).append((name, qty))
        for parent, lines in sorted(need.items()):
            placed = _day(m + timedelta(days=r.randint(1, 5)))
            if placed > ctx.today:
                continue
            po_seq += 1
            po = _order(ctx, own, r, po_seq, parent, lines, placed, info)
            if po is not None:
                pending.append(po)
                if po.get("paid_on"):
                    money["po_payments"].append({"date": po["paid_on"], "parent": parent, "vendor": po["vendor"],
                                                 "ref": po["ref"], "amount": po["total"]})
        # What the departments draw this month, then taken in date order so that
        # goods are issued only once they are in.
        draws = []
        days = cal.school_days(m, month_end) or [_day(m)]
        for p in PRODUCTS:
            name, use, dept = p[0], p[9], p[13]
            want = use * CLASS_MONTH[m.month]
            if p[2] == "Examination":
                want = p[10] * EXAM_MONTH.get(m.month, 0) * (1.0 if name.startswith("Answer") else 0.6)
            want = int(round(want * r.uniform(0.75, 1.25)))
            if want <= 0:
                continue
            n = 1 if want < 6 else r.choice([2, 2, 3])
            for i in range(n):
                d = days[min(len(days) - 1, int(len(days) * (i + r.random()) / n))]
                who = dept if dept != "Classrooms" else r.choice(["Primary wing", "Middle school", "Senior wing"])
                draws.append((d, name, want // n + (want % n if i == 0 else 0), "ADJUSTMENT", f"Issued to {who}", 10, 5 + i))
        if r.random() < 0.18:
            name = r.choice(["Test Tubes (15 ml, 12)", "Microscope Slides (50)", "LED Tube Light (20 W)", "Football (Size 5)"])
            draws.append((_day(m + timedelta(days=r.randint(8, 20))), name, 1, "DAMAGE", {
                "Test Tubes (15 ml, 12)": "Packet dropped in the chemistry lab",
                "Microscope Slides (50)": "Box broken during a practical",
                "LED Tube Light (20 W)": "Fused on fitting, not under warranty",
                "Football (Size 5)": "Punctured on the main ground"}[name], 15, 30))
        if m == date(2026, 3, 1):
            draws.append((date(2026, 3, 27), "Board Duster", 2, "ADJUSTMENT", "Physical stock count 2025-26: 2 short", 16, 0))
        for d, name, qty, mode, desc, hh, mm in sorted(draws, key=lambda x: (x[0], x[1], x[6])):
            if d > ctx.today:
                continue
            arrivals(d)
            qty = min(qty, on_hand[name])
            if qty <= 0:
                continue
            on_hand[name] -= qty
            own.put("inv-stock-out", f"OUT|{name}|{_iso(ctx, d, hh, mm)}", {
                "product": name, "date": _iso(ctx, d, hh, mm), "category": info[name][2], "qty": qty, "mode": mode, "orderId": "", "description": desc},
                created=ctx.at(d, hh, mm))
            outs += 1
        arrivals(month_end)
    # Orders still in the pipeline: one awaiting approval and a draft.
    r = ctx.rng("stock:open-orders")
    for status, parent, lines in (("Pending Approval", "Sports", [("Football (Size 5)", 10), ("Cricket Ball (Leather)", 24)]),
                                  ("Draft", "Laboratory", [("Hydrochloric Acid (500 ml)", 12), ("Litmus Paper (Blue, 100)", 10)])):
        po_seq += 1
        _order(ctx, own, r, po_seq, parent, lines, cal.prev_school_day(ctx.today - timedelta(days=r.randint(1, 4))), info,
               status=status)
    ctx.count("stock issues", outs)
    ctx.count("purchase orders", po_seq)


def _order(ctx: Ctx, own: "Owned", r, seq: int, parent: str, lines: list, placed: date, info: dict, status: str | None = None):
    """One purchase order and, once its goods are in, the stock-in rows that name it."""
    vendor = SUPPLIER_OF[parent]
    items, total, subtotal, tax = [], 0.0, 0.0, 0.0
    for i, (name, qty) in enumerate(lines):
        p = info[name]
        rate = p[12]
        sub = round(qty * p[6], 2)
        t = round(sub * rate / 100, 2)
        items.append({"id": f"l{seq:03d}{i}", "product": name, "category": p[2], "quantity": qty, "unit_cost": p[6],
                      "tax_rule": f"GST ({rate}%)", "tax_rate": rate, "tax_inclusive": False, "subtotal": sub,
                      "tax_amount": t, "total": round(sub + t, 2), "received": 0})
        subtotal, tax = subtotal + sub, tax + t
    total = round(subtotal + tax, 2)
    arrive = _day(placed + timedelta(days=r.randint(5, 12)))
    pay = _day(arrive + timedelta(days=r.randint(12, 30)))
    cancelled = status is None and seq % 37 == 11
    if status is None:
        if cancelled:
            status = "Cancelled"
        elif arrive > ctx.today:
            status = "Approved"
        else:
            status = "Completed"
    partial = status == "Completed" and (ctx.today - arrive).days < 25 and len(items) > 1 and seq % 2 == 0
    if partial:
        status = "Partially Received"
    if status in ("Completed", "Partially Received"):
        for k, it in enumerate(items):
            it["received"] = it["quantity"] if not (partial and k == len(items) - 1) else it["quantity"] // 2
    got = sum(it["received"] * it["unit_cost"] * (1 + it["tax_rate"] / 100) for it in items)
    paid = status == "Completed" and pay <= ctx.today
    data = {
        "vendor": vendor, "category": parent, "expected_date": (placed + timedelta(days=10)).isoformat(),
        "status": status, "payment_status": "Paid" if paid else "Unpaid",
        "notes": ("Called off: the supplier could not hold the quoted rates" if cancelled else
                  f"Quotation dated {placed - timedelta(days=3):%d %b %Y}"),
        "items": items, "item": items[0]["product"], "item_count": len(items),
        "quantity": sum(it["quantity"] for it in items), "subtotal": round(subtotal, 2), "tax_amount": round(tax, 2),
        "total": total}
    rid = own.put("purchase-orders", f"GV-PO-{seq:04d}", data, created=ctx.at(placed, 11, 20))
    ref = "PO-" + str(rid).replace("-", "")[:8].upper()
    for it in items:
        if it["received"] <= 0:
            continue
        own.put("inv-stock-in", f"IN|GV-PO-{seq:04d}|{it['product']}", {
            "purchaseOrderId": str(rid), "product": it["product"], "category": it["category"], "qty": it["received"], "mode": "PURCHASE", "orderId": ref,
            "description": f"Received against purchase order {ref} from {vendor}",
            "date": _iso(ctx, arrive, 12, 15)}, created=ctx.at(arrive, 12, 15))
    out = {"status": status, "vendor": vendor, "ref": ref, "total": round(got, 2) if status != "Cancelled" else 0,
           "arrive": arrive, "lines": items, "paid_on": pay if paid else None}
    if status in ("Cancelled", "Draft", "Pending Approval"):
        return None
    return out


# ── the student store ────────────────────────────────────────────────────────
def _store(ctx: Ctx, own: "Owned", money: dict) -> None:
    made = ctx.at(date(2024, 3, 27), 11)
    for name, code, cat, unit, price, cost, opening, reorder, _v in STORE:
        ctx.record("inv-store-product", {"name": name}, {"code": code, "category": cat, "unit": unit, "price": price,
                                                         "cost": cost, "opening": opening, "reorder": reorder,
                                                         "status": "Active"}, created=made)
    buyers = ctx.dicts("""
        SELECT s.id, trim(s.first_name || ' ' || coalesce(s.last_name,'')) AS name, s.admission_no AS adm,
               s.profile->>'fatherContact' AS phone, y.name AS year, c.name AS class, sec.name AS letter,
               e.enrolled_on, e.left_on, y.start_date, y.end_date, c.level
          FROM student_enrollments e JOIN students s ON s.id=e.student_id JOIN academic_years y ON y.id=e.academic_year_id
          JOIN classes c ON c.id=e.class_id JOIN sections sec ON sec.id=e.section_id
         WHERE e.school_id=%s AND c.name NOT LIKE 'QA%%' AND s.admission_no LIKE 'ADM-%%'
         ORDER BY y.start_date, s.admission_no""", (ctx.school,))
    shelf = {s[0]: s[6] for s in STORE}
    info = {s[0]: s for s in STORE}
    orders = ins = 0
    for m in months(START, ctx.today):
        r = ctx.rng(f"store:{m:%Y-%m}")
        month_end = min(date(m.year + (m.month == 12), m.month % 12 + 1, 1) - timedelta(days=1), ctx.today)
        # Stock up before the rush: the store's own deliveries.
        for name, code, cat, unit, price, cost, opening, reorder, vendor in STORE:
            per_month = reorder * 2                     # what a new-session month sells
            expect = per_month * STORE_MONTH[m.month] * 1.2
            if shelf[name] - expect < reorder:
                qty = int(round(max(per_month * 2, reorder * 2) / 10.0)) * 10
                d = _day(m - timedelta(days=6) if m.month in (4, 6) and m > START else m + timedelta(days=1))
                if d > ctx.today:
                    continue
                bill = f"{'SVS' if vendor.startswith('Sri') else 'KU'}/{d:%y%m}/{r.randint(100, 999)}"
                own.put("inv-store-stock-in", f"SIN|{name}|{_iso(ctx, d, 11, 40)}", {
                    "product": name, "date": _iso(ctx, d, 11, 40), "category": cat, "qty": qty, "mode": "PURCHASE", "orderId": bill,
                    "description": f"Delivery from {vendor}, bill {bill}"}, created=ctx.at(d, 11, 40))
                shelf[name] += qty
                ins += 1
                money["store_purchases"].append({"date": _day(d + timedelta(days=r.randint(7, 20))), "vendor": vendor,
                                                 "bill": bill, "amount": qty * cost, "what": name})
        # Children buying.
        here = [b for b in buyers if (b["enrolled_on"] or b["start_date"]) <= month_end
                and (b["left_on"] or b["end_date"]) >= m and b["start_date"] <= m <= b["end_date"]]
        days = cal.school_days(m, month_end)
        if not here or not days:
            continue
        n = int(round(len(here) * 0.35 * STORE_MONTH[m.month] * r.uniform(0.8, 1.2)))
        for k in range(n):
            b = r.choice(here)
            name = r.choice([s[0] for s in STORE if not (s[0].startswith("Uniform Skirt") and r.random() < 0.5)])
            qty = r.choice([1, 1, 1, 2, 2, 3]) if info[name][2] != "Stationery" or "Notebook" not in name \
                else r.choice([4, 6, 8, 10])
            d = r.choice(days)
            if d > ctx.today:
                continue
            recent = (ctx.today - d).days
            status = ("Pending" if recent <= 2 and r.random() < 0.6 else
                      "Paid" if recent <= 6 and r.random() < 0.5 else
                      "Cancelled" if r.random() < 0.02 else "Delivered")
            if status == "Delivered" and shelf[name] < qty:
                status = "Paid" if recent <= 10 else "Cancelled"
            price = info[name][4]
            data = {"student": b["name"], "student_id": str(b["id"]), "admission_no": b["adm"], "phone": b["phone"],
                    "class_name": f"{b['class']} - {b['letter']}", "product": name, "item": name,
                    "category": info[name][2], "quantity": qty, "unit_price": price, "amount": qty * price,
                    "status": status}
            hh, mm = 8 + r.randint(0, 6), r.randint(0, 59)
            oid = own.put("orders", f"GV-SO-{m:%Y%m}-{k:03d}", data, created=ctx.at(d, hh, mm))
            orders += 1
            if status in ("Paid", "Delivered"):
                money["store_sales"][m] = money["store_sales"].get(m, 0) + qty * price
            if status == "Delivered":
                shelf[name] -= qty
                own.put("inv-store-stock-out", f"SOUT|GV-SO-{m:%Y%m}-{k:03d}", {
                    "storeOrderId": str(oid), "product": name, "category": info[name][2], "qty": qty, "orderId": str(oid), "mode": "ORDER",
                    "description": f"Store order delivered to {b['name']} ({b['adm']})",
                    "date": _iso(ctx, d, hh, mm)}, created=ctx.at(d, hh, mm))
    ctx.count("store orders", orders)
    ctx.count("store deliveries in", ins)
